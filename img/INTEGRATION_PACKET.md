# IMG integration packet R2 (for the CORE 10 Lead)

Branch `img/workspace-r2` (from `81905c1`). Base: canonical `ccr-8b686ba2-vitt45` at **`85d5005`** (one-way merge `e0d382c`; D-IMG-23).
MC04 ruling 2026-12-08 16:08: integration waits for B09 admission (option ii); `img/workspace` stays sealed at `81905c1`. Everything here
is a **candidate**: nothing is merged into another branch and nothing is activated. Synthetic data only. At B09 only the rebase and the
verification remain.

## 1. Files → packages

| File | SHA-256 | Package / destination |
|---|---|---|
| `img/sql/01_img_tables.sql` | `b10ccb384dda912960e55fc8895c17cdf307adfc6697c7a269d5cd36aa33cf6a` | B09 protected boundary, part 1 of one numbered migration |
| `img/sql/02_img_writers.sql` | `14ac32dc2145a5911b1f26c2d26ff9789c59fd0fa7b73bfc6ef44cad4eda05b0` | B09 writers, read, HELD surfaces, registry rows (`handler_migration '000'` → assigned number), command-schema rows |
| `migrations/057_img_protected_boundary.sql` (built, not committed) | `d02be0c96f7b7892634e47a3c63355db100bed71b4de13ee9411aba4d3e55a1e` | `bash img/handoff/build_migration.sh 057` (01 + blank line + 02, 20 × `'000'` → `'057'`) |
| `img/tests/img-postgres.mjs` | `8eebb9e6b17ab380b1e7474e4f8cb485da27528d9c2bb030e24e438bc1d87e07` | B09 acceptance suite (16 tests); run from `tests/postgres.py` as receipt key `img_postgres` (handoff patch 3) |
| `img/tests/run.py` | `831afced9f2d8ae3de129804bcb116846fd5dc2202ea286ce05bd0ee71b0601d` | Workstream harness only (fail-first and the unnumbered run) |
| `img/handoff/*.patch`, `img/handoff/README.md` | see README | The five companion changes to shared files (§5), applied and run locally only |
| `img/master_corrections/MC-IMG-01..15.md` | — | Master corrections; each ends with its R2 section (§6) |
| `img/DECISIONS.md` | — | D-IMG-01..35; residual risks R-IMG-1..5 and their R2 state (§7) |
| `img/reports/*` | — | `STATUS.md`, `MC04_NOTE_R2.md`, `REGRESSION.md`, `full_postgres_r2.md`/`.json`, `test_run.json`, `fail_first.json`, `r2_base_rerun.json`, `r2_red_on_r1_sql.json` |

Objects created: schema `img`, eleven tables — the seven Master tables (`protected_baseline_manifest`, `protected_scope_binding`,
`parity_case`, `bridge_proposal`, `bridge_parity_binding`, `protected_configuration_receipt`, `protected_configuration_source_member`) and
four support tables (`protected_setting_proposal`, `protected_setting`, `protected_source_refusal`, `command_schema`; listed in
`governance/storage-sources.json` support_tables by handoff patch 5). Also:

- private helpers `img.*` (definer only; no app EXECUTE, no schema USAGE);
- eleven `api.img_*` SECURITY DEFINER functions, owned by `c10_definer`, pinned search_path, EXECUTE to `c10_app_writer` only. Labels
  (immutable `img.command_schema`): **8 WRITER** (RegisterBaselineEvidence, Propose/Certify/RevokeProtectedScopeBinding, OpenParityCase,
  RecordParityEvidence, ProposeImgProtectedSetting, ConfigureImgProtectedSetting), **1 WRITER_HELD** (ProposeBridge), **1 READ**
  (ReadProtectedImg), **1 STUB_HELD** (`api.img_request_bridge_activation`, no registry row);
- **ten** rows each in `iam.grantable_action` and `sas.action_work_class` (9 writers + 1 read; ProposeBridge `HELD`; NONMONETARY /
  MANDATORY; `first_owner_default` false).

No existing object is altered (K-3 slice `IMG`: `may_replace` empty; the runtime K-3 backstop reports no change).

## 2. Flow (what runs now)

1. Custodian (exact BUSINESS-scope grant) → `api.img_register_baseline_evidence`: canonical custodian source; the stored artifact is the
   canonical source manifest. Any non-admitted source → one uniform refusal; 5 refusals/24 h → rate-limited.
2. `api.img_propose_scope_binding` → another person `api.img_certify_scope_binding`.
3. `api.img_open_parity_case` per (release, environment, test) → truthful `api.img_record_parity_evidence` (PASS/FAIL; FAIL kept).
4. `api.img_propose_protected_setting` → `api.img_configure_protected_setting` (tightening: second person; relaxation: 052 request on the
   exact change digest, independent reviewers, adopted by the requester).
5. `api.img_read_protected_status`: minimized; reports `propose_bridge`, `parity_required_set`, `rec_backup_restore` = HELD,
   `rollback_evidence` = CANDIDATE_ONLY, `img_bridge_lane` = HELD.
6. `api.img_propose_bridge` → **55000 HELD** before authority (MC-IMG-07, MC-IMG-09). `api.img_request_bridge_activation` → 55000 HELD.
7. `api.img_revoke_scope_binding` → everything protected HELD again.

## 3. Tests (`img/tests/img-postgres.mjs`, 16 tests)

IMG-H1a, IMG-H1b (H1 subject binding), IMG-00 (structure), IMG-01 (baseline, MC-02/03/13), IMG-02 (binding), IMG-03 (parity, MC-05/06),
IMG-04 (ProposeBridge HELD + preconditions, MC-07/08/09), IMG-05 (read), IMG-06 (B09 exit, uniform refusal, rate guard), IMG-07
(revocation), IMG-08 (immutability, writer guard), IMG-09 (closed dispatch, receipts, MC-10), IMG-10 (IMG_BRIDGE HELD), IMG-11 (B3
settings), IMG-12 (no general surface, MC-11), IMG-13 (typed schemas, MC-15).

## 4. Verification (in the order the Owner set)

See `img/reports/STATUS.md` for the result table and `img/reports/full_postgres_r2.md` for the full run.

1. Fail-first on base 001–056 without img: `img/reports/fail_first.json`.
2. All IMG tests on 001–056 + img/sql: `img/reports/test_run.json`.
3. Full `tests/postgres.py` with the five companion changes applied locally (057 built by the script): `img/reports/full_postgres_r2.md`.

## 5. Companion changes (patches in `img/handoff/`, not committed to shared files)

1. `tests/b02-guards-postgres.mjs`: pinned `sas.action_work_class` rows = 41 measured + 10 IMG rows (`…:057`).
2. `tests/b02-configuration-engine-postgres.mjs` K01 and `tests/b02-capability-method-postgres.mjs` `grantable_rows`: `iam.grantable_action`
   total = measured baseline **39 + 10 IMG rows = 49** (MC04 B4; not a blind 39→48: R2 has 10 rows).
3. `tests/postgres.py`: database `b09_img`, run `img/tests/img-postgres.mjs`, img schema census identical after dump/restore, receipt key
   `img_postgres`; `tools/b02_gates.py` registers the `img_postgres` gate and re-pins guards rows (+10), `grantable_rows` 49 and the
   full-chain FK census 0/584 → 0/654; `tests/fixtures/b02_receipt_valid.json` gets the same measured values; `.github/workflows/b01.yml` allow-lists 057, `img/`, and the two
   test files of change 4.
4. Schema inventories gain `img` (and `sim` where missing): `tests/postgres.py` owner census, `tests/database.sql` forced-RLS list,
   `tests/restricted-runtime-postgres.mjs` table-privilege list, `deploy/release-check.py` core schema lists.
5. Governance: `governance/B02.json` K-3 `"057": "IMG"`, `may_replace.IMG = []`; `governance/storage-sources.json` support_tables +4
   (count 65, mc04_review_count 36).

## 6. Master corrections

ADOPT: MC-IMG-01, 03, 04, 05, 06 (+ exact environment), 12, 14. AMEND: MC-IMG-02, 07, 08, 09, 10, 11, 13 (+ B3), 15. Per item:
`img/reports/MC04_NOTE_R2.md` and the R2 section of each file.

## 7. Decisions

`img/DECISIONS.md`: R1 D-IMG-01..22 (history), R2 D-IMG-23..35 (each names the R1 row it replaces), residual risks after R2.

## 8. Still HELD

| # | HELD item | Re-entry |
|---|---|---|
| H-1 | IMG_BRIDGE activation / IMG GO | 07E35R IMG_BRIDGE attestation (MC-IMG-12); Owner IMG GO; B09 exit evidence |
| H-2 | ProposeBridge writer (registry HELD; refuses before authority) | B09: scoped protected RequestAction lifecycle (MC-IMG-07) **and** versioned release parity manifest (MC-IMG-09), then registry SUPPORTED |
| H-3 | Required parity set from a versioned release manifest | B09 release-manifest producer |
| H-4 | REC backup/restore; protected artifact namespace (R-IMG-4) | B09 `rec.*` slice |
| H-5 | Rollback PASS verdict (rollback stays CANDIDATE_ONLY evidence) | 049 verdicts on `ops.evidence_artifact`, after H-4 |
| H-6 | OPEN / NOT_RUN parity results via RecordParityEvidence | 049 admits evidence for them |
| H-7 | IMG UI, language keys, any general-resolver family for `img.bridge` (MC-IMG-11 forbids the general path) | UI slice after integration, through the one protected adapter |
| H-8 | Any real IMG source, data, report or identity | Owner's custodian, at runtime only |
