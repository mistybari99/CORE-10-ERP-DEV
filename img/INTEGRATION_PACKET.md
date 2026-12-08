# IMG integration packet (for the CORE 10 Lead, CLAUDE-B02-LEAD-01)

Branch `img/workspace`. Base: canonical `ccr-8b686ba2-vitt45` at `513348f` (D-IMG-01). Everything here is a **candidate**. Nothing has been
merged into another branch, and nothing is activated. Synthetic data only.

## 1. Files → packages

| File | SHA-256 | Package / destination |
|---|---|---|
| `img/sql/01_img_tables.sql` | `00322c70179cb767ab352f47875aa5f93aaeb889938aaf29491cee9adcb16fbb` | B09 protected boundary. It becomes part 1 of one numbered migration (next free number after the base head 055 at integration time), applied before part 2. |
| `img/sql/02_img_writers.sql` | `ada25bfeed4371c97ead0dc01b3125205340ea83d15bf29e2f511e9237924679` | B09 (writers, read, HELD activation stub), plus the registry rows of the B02 K-1/K-5 registries (`iam.grantable_action`, `sas.action_work_class`). Replace `handler_migration '000'` with the assigned number. |
| `img/tests/img-postgres.mjs` | `08bb8c7fd79845d5bc91a1e79f467ef5bedf3a85acf8845e3754acde52216a40` | B09 acceptance suite. It moves to `tests/` and is wired into `tests/postgres.py` as its own database, with a receipt key such as `img_protected_boundary_postgres`. |
| `img/tests/run.py` | `66c62a03dcbb7b3ddb0148647f54a7b8636ac53dff4c3ddb6b4f07db26ea5d5b` | Workstream harness only. It is not needed after integration, because `tests/postgres.py` takes its place. |
| `img/inventory.md`, `img/inventory_files.tsv` | — | Inventory of every IMG input in Master R02 (B09, B08/B11/B12 PROTECTED_IMG route, OD-08, R130). |
| `img/master_corrections/MC-IMG-01..15.md` | — | Master corrections for MC04 adoption (§6). |
| `img/DECISIONS.md` | — | Technical decisions D-IMG-01..22 and residual risks R-IMG-1..5 (§7). |
| `img/reports/*` | — | Evidence: `fail_first.json`, `test_run.json`, `REGRESSION.md`, `STATUS.md`. |

Objects created: schema `img`, eight tables. Seven are the Master's: `protected_baseline_manifest`, `protected_scope_binding`, `parity_case`,
`bridge_proposal`, `bridge_parity_binding`, `protected_configuration_receipt`, `protected_configuration_source_member`. The eighth is the
`protected_setting` table (MC-IMG-13). Also created:

- private helpers `img._*`, `img.setting_default` and `img.bridge_payload`;
- ten `api.img_*` SECURITY DEFINER functions, owned by `c10_definer` and EXECUTE to `c10_app_writer` only;
- nine rows each in `iam.grantable_action` and `sas.action_work_class` (all NONMONETARY / MANDATORY, `first_owner_default` false):
  RegisterBaselineEvidence, ProposeProtectedScopeBinding, CertifyProtectedScopeBinding, RevokeProtectedScopeBinding, OpenParityCase,
  RecordParityEvidence, ProposeBridge, ConfigureImgProtectedSetting, ReadProtectedImg.

No existing object is altered.

## 2. End-to-end flow (what runs)

1. A custodian with an exact BUSINESS-scope grant runs `api.img_register_baseline_evidence`, which creates the BASELINED manifest. The
   protected source can never be claimed again in any tenant.
2. The custodian runs `api.img_propose_scope_binding` (PROPOSED). The binding must name an Owner approval artifact and an in-force
   restricted policy version.
3. Another person runs `api.img_certify_scope_binding` (CERTIFIED). The proposer can never certify.
4. The custodian runs `api.img_open_parity_case` once per test and candidate release (OPEN, NOT_RUN).
5. A tester runs `RecordEvidence` (049) on the candidate release. A different person, by default, runs `api.img_record_parity_evidence`.
   It is truthful only (RECORDED; PASS or FAIL, and FAIL is kept).
6. The custodian runs `RequestAction('ProposeBridge', img.bridge_payload(...))`. Independent reviewers approve it (the Owner's POL route
   quorum). The custodian then runs `api.img_propose_bridge`, which adopts exactly the approved payload with the whole parity set and
   produces a PROPOSED proposal with its parity bindings.
7. `api.img_read_protected_status` returns a minimized status. `api.img_request_bridge_activation` returns **HELD** (IMG_BRIDGE).
8. `api.img_revoke_scope_binding` makes everything protected HELD again. A new chain can then start.

This whole flow runs in tests IMG-01 → IMG-07. The result is 13 of 13 tests passing, 124 checks.

## 3. Test list (`img/tests/img-postgres.mjs`)

| ID | Proves | Checks |
|---|---|---|
| IMG-H1a | Writers HELD (55000) until a provider subject key is pinned (H1) | 3 |
| IMG-H1b | Unbound subject and other-subject binding refused (42501) | 3 |
| IMG-00 | Every Master column kept; 8 tables FORCE RLS; no app or PUBLIC table privilege; writers definer-owned, pinned search_path, app-executable only; private helpers not app-callable; 9 + 9 registry rows | 7 |
| IMG-01 | Baseline manifest: exact BUSINESS scope; root grant does not reach it; input and credential refusals; artifact hash = stored artifact; replay; key reuse; `baseline.rebaseline` BLOCKED (default) → ALLOWED → BLOCKED; stale seq | 17 |
| IMG-02 | Scope binding: policy in force; approval artifact; manifest of the scope; no backdating; HELD until certified; one live chain; proposer cannot certify; certify needs grant; unknown id discloses nothing; append-only chain | 14 |
| IMG-03 | Parity: OPEN ×3; duplicate; unknown release; uncertified manifest HELD; 4 untruthful refusals; missing receipt; NOT_RUN HELD; separation default; stale version; RECORDED PASS and replay; RECORDED final; FAIL retained; SELF_ALLOWED and back; owner and app cannot edit | 22 |
| IMG-04 | Bridge: no cherry-picking; ALL_PASS gate default → ALL_RECORDED → back; no proposal before review; requester cannot review; quorum 2; exact payload only; adopter = requester; mapping ≠ rollback; PROPOSED and replay; one adoption; approval_ref = independent APPROVE; request ADOPTED; parity snapshot truthful incl. FAIL | 16 |
| IMG-05 | Read: exact grant + certified binding; no source_ref; lane HELD / not eligible; root, other-scope and plain members refused; read attributed | 9 |
| IMG-06 | **B09 exit**: other tenant cannot read, write, certify, revoke or reference; protected source not copyable (two attempts); app role no table access; definer under another tenant context sees nothing; exactly one holder; no cross-tenant reference | 11 |
| IMG-07 | Revocation: needs grant; everything HELD after; old row frozen; REVOKED final; new chain with history kept | 6 |
| IMG-08 | No UPDATE, DELETE, TRUNCATE or direct INSERT on any of the 8 tables, even by the database owner; nothing changed | 5 |
| IMG-09 | One configuration receipt per write by dispatch; members complete and ordered; custodian decision = ALLOW at the same scope; every row audited; audit hash chain intact (recomputed) | 6 |
| IMG-10 | IMG_BRIDGE HELD: activation stub 55000; 020/044 lane producer refuses; lane inactive with no lane row; bridge state PROPOSED only; `img.bridge` key not in the general resolver | 5 |

Evidence:

- **Fail-first** (`img/reports/fail_first.json`, migrations only, same suite file `08bb8c7f…`): 0 of 13 pass. Setup succeeded, so every
  failure is the missing IMG code.
- **Full run** (`img/reports/test_run.json`): 13 of 13 pass, on PostgreSQL 17.12 (pinned image), 55 migrations, head `055_configuration_engine.sql`.

Reproduce with `python3 img/tests/run.py --without-img` and `python3 img/tests/run.py`. Docker and the pinned image are required.

## 4. What was not run here

- The full `tests/postgres.py`. It belongs to the canonical CI and the Lead's integration run.
- Five B02 suites were run with img/sql applied (`img/reports/REGRESSION.md`).
- The web, TS and runtime layers. No UI is built: `UI-RegisterBaselineEvidence`, `UI-ProposeBridge` and `UI-RecordParityEvidence` stay
  DESIGN_ONLY (H-7).

## 5. Required companion changes at integration (outside img/, not made here)

1. `tests/b02-guards-postgres.mjs`: add the 9 IMG rows to the pinned `sas.action_work_class` list, with the real migration number.
2. `tests/b02-configuration-engine-postgres.mjs` K01: `iam.grantable_action` total 39 → 48.
3. `tests/postgres.py`: wire the IMG suite in.
4. Release/governance lists that enumerate schemas, if any, gain `img`. Example: the release-check core schema list touched by `513348f`.
5. `governance/B02.json` or the B09 register: record the IMG slice and its HELD items.

## 6. Master corrections (`img/master_corrections/`)

| ID | Kind | Summary |
|---|---|---|
| MC-IMG-01 | gap | manifest: + scope_id, artifact_id (FK to the stored artifact with its hash), command_receipt_id, registered_by; immutable |
| MC-IMG-02 | contradiction | B09 "no copying" vs tenant-scoped unique key → global `UNIQUE (source_sha)` |
| MC-IMG-03 | contradiction | `legacy_id` (request) vs `legacy_key` (column); state BASELINED only; re-baseline = setting |
| MC-IMG-04 | gap | scope binding append chain (previous_binding_id, actor, receipt, approval artifact); unique key replaced; certifier ≠ proposer |
| MC-IMG-05 | gap | parity case: release/environment/receipts; closed enums; OpenParityCase producer |
| MC-IMG-06 | contradiction | parity unique key per candidate release |
| MC-IMG-07 | gap | bridge approval_ref mandatory (POL review); + request/receipt/digest/scope/release |
| MC-IMG-08 | contradiction | ref kinds: rollback → ops.evidence_artifact (rec.* HELD); approval → pol.review_decision only |
| MC-IMG-09 | contradiction | "include OPEN/NOT_RUN" vs required receipt → whole set, OPEN blocks, FAIL shown; + parity_result |
| MC-IMG-10 | gap | configuration receipt member_count; closed dispatch keys; member format |
| MC-IMG-11 | gap | `img.bridge` setting family not in the general resolver; kept separate and protected |
| MC-IMG-12 | gap | 07E35R has no IMG_BRIDGE attestation → activation HELD |
| MC-IMG-13 | gap | `img.protected_setting` for three unvalued business choices (safest defaults) |
| MC-IMG-14 | contradiction | CFG-50 dispatch 177/179 bind img.bridge_proposal although no bridge exists yet |
| MC-IMG-15 | gap | command request schemas: scope, idempotency, expected versions, review reference; 6 new candidate commands |

## 7. Decisions

See `img/DECISIONS.md`, D-IMG-01..D-IMG-22:

- base and branch: 01, 02;
- placement and numbering: 03;
- test runtime: 04;
- immutability: 05;
- exact-scope authority: 06;
- source_ref safety: 07;
- no copy: 08;
- certified-binding gate: 09;
- POL independent review of ProposeBridge: 10;
- truthful parity: 11;
- settings and defaults: 12;
- mandatory controls: 13;
- minimized read: 14;
- no existence disclosure: 15;
- receipts and audit: 16;
- error classes: 17;
- canonical payload function: 18;
- rollback verification: 19;
- IMG_BRIDGE HELD: 20;
- re-baseline chain: 21;
- pinned-suite impact: 22.

Residual risks: R-IMG-1..5.

## 8. Still HELD

| # | HELD item | Re-entry |
|---|---|---|
| H-1 | **IMG_BRIDGE activation / IMG GO.** No producer exists, `api.img_request_bridge_activation` returns 55000, and the bridge state is PROPOSED only. | 07E35R IMG_BRIDGE attestation (MC-IMG-12); Owner IMG GO (OD-08); B09 exit evidence; Lead integration |
| H-2 | `rec.backup_manifest` / `rec.restore_plan` as rollback kinds; a dedicated protected artifact store (R-IMG-4) | B09 backup/restore slice |
| H-3 | Parity results OPEN / NOT_RUN through RecordParityEvidence (no admitted evidence) | 049 admits evidence for them |
| H-4 | Independent PASS verdict on the rollback artifact itself | 049 admits verdicts on `ops.evidence_artifact` |
| H-5 | Scoped RequestAction, so the ProposeBridge request can live at the protected scope (R-IMG-3) | 052 scoped request lifecycle |
| H-6 | Whether changing a protected setting needs a second reviewer (business choice, not invented; R-IMG-5) | Owner, inside the system |
| H-7 | IMG UI surfaces (07E38R rows 108–110), language keys, and the `img.bridge` family in the general configuration resolver (MC-IMG-11) | UI and configuration slices after integration |
| H-8 | Any real IMG source, data, report or identity. None exists in the sources and none is created (R130). | Owner's custodian, at runtime only |
