# B03 pre-build: Step 0 readiness check

Writer: the B03 pre-build thread (Claude Code), branch `b03/workspace`. Date: 2026-12-08.
Status words follow the evidence. Nothing here is an admission, an approval, a runtime PASS or a new Master.

## 1. Base

| Item | Value | Evidence |
|---|---|---|
| Branch head before the sync | `74d83d8` (created from `2bc1889`) | `git log` |
| Sync (README §5, one direction) | merged `9082e35` (pure merge of PR #33) as `a6fd204` | tree of `9082e35` = tree of `23dc8b4` = `59408e85…`; exact-head CI 48016557469 on `23dc8b4`: `completed / success` (read with `gh api`) |
| What the sync brought | migration `056_effect_basis_hold.sql`, `tests/b02-effect-basis-postgres.mjs`, the B02 exit record (`governance/B02.json` package_gate.exit) and the Owner B03 instruction record | `git diff --stat 74d83d8 a6fd204` (14 files) |
| Migrations on the branch | 001–056 | `ls migrations` |
| B03 numbers (provisional) | S1 057, S1R 058, S2 059, S3a 060, S3b 061, S4 062, S5 063; S0 has no migration | `b03/DECISIONS.md` D-01 |
| R02 sources | `01_TABLE_DESIGN_CANDIDATE.json` sha256 `cae3bc34…49df`, `02_COMMAND_DESIGN_CANDIDATE.json` sha256 `e2870d32…5897`, read from `origin/img/workspace:img/sources/execution_pack/` into a scratch folder (not committed). Both match `img/sources/SHA256SUMS` and the bundle's pins. | `sha256sum` |

## 2. Sources read, in precedence order (README §3)

| # | Source | Read | Note |
|---|---|---|---|
| 1 | MC04 Final Readiness Handoff 07:43 (`1VchK5Q…`) | in full | binding; its corrections win |
| 2 | MC04 rulings 10:14 (`1rXInFh…`) | in full | Q-E1, Q-E2, Q-E3, Q-H1, tracking TR-01..TR-08 |
| 3 | Lead B03 design-only bundle (`1xf6wLh…`) | in full (85,331 chars) | slice plan, acceptance map, AP04–07 deltas, admission skeleton, E-1, E-2 |
| 4a | MC04 readiness Part 1 and Part 2, 06:45 (`1lN5_qD…`, `1aKigUi…`) | in full | read by a helper agent; quotes checked against saved text |
| 4b | MC04 consolidated report 07:24 (`1QxFlYO…`, 7,717 lines) | searched in full for every E-1 / E-2 term | read by a helper agent; the bundle had **not** read it |
| 5 | Master R02 / execution pack (img/workspace) | the table and command design JSON | not committed |
| 6 | `governance/B02.json` thread_contracts K-1..K-7, package_gate.exit | in full for the B03-relevant parts | |

## 3. Bundle against the 06:45, 07:24, 07:43 documents and the Master

### 3.1 Agreements (no action)

| Topic | Bundle | 06:45 / 07:24 / 07:43 | Result |
|---|---|---|---|
| Slice order | S0, S1, S1R, S2, S3a, S3b, S4, S5 (S4 paper/offline, S5 opening/import) | 07:43 §3 same; 07:24 L205–207 same; 07:24 §4 headers (L73, L79) swap S4/S5 — superseded by 07:43 §3 | AGREE |
| T243 master_retirement in S3b | yes | 06:45 P1 L175–177 and 07:24 L207: "Move master_retirement T243 from S5 to S3b" | AGREE |
| RPT pointers T363–T366 | corrected | 07:43 §3 correction | AGREE |
| Migration letters D049 B050 C051 E052 F053 H054 G055 | yes | 07:43 §3 | AGREE (and 056 = Q, merged) |
| ApproveOpening | contract only, native posting B04, no rename | 07:43 P4; 07:24 | AGREE |
| AP05 | M011 NULL-only CHECK kept, no T359, RETAIN | 07:43 P3 | AGREE |
| T238 factors | > 0, numeric(38,12), scale ≤ 12 | 06:45 P1 L75 "minimum 1", L94–95 precision 0..12 numeric(38,12) | AGREE |
| Paired barcode keys | both or neither | 06:45 P1 L77; 07:24 L69 | AGREE |
| Exit gate | DAG text | 06:45 EG-1..EG-5 (all PARTIAL); 07:24 L209: G3/G4/G5 mandatory, "keep B03 exit OPEN or obtain precise material phased-exit amendment" | AGREE |

### 3.2 Differences found (bundle vs later evidence)

| # | Topic | Bundle | Other source | Disposition |
|---|---|---|---|---|
| R-1 | Live state | "B, C integration pending; E, F, H not started" (from 07:43) / local worktree fe8fce8 | Live branch now: all B02 slices A–H, G 055 and Q 056 merged; B02 exit record merged (PR #33); `package_gate exit B02` PASS recorded; `package_exit` still false; exit_receipt pending | Fact, re-pinned here. B02 exit **not** complete → B03 **not** admitted |
| R-2 | Opening evidence subject | "opening document pair, on the opening batch subject" | 07:24 L77: `OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT` + T422 `opening_import_intent_id`; 07:24 RD-024 and 06:45 P1 L83: `OPENING_SOURCE_DOCUMENT / REGISTERED_OPENING_SCOPE` | Three different candidate subjects, none admitted → MC04 question Q-1 |
| R-3 | Consent evidence pair | `(<consent kind>, PARTY)`; kind label open | 07:24 L63: `PARTY_CONSENT_EVIDENCE / PARTY`, "with actual T422 party FK … reviewed before publication" | Label now named by source as a proposal; still not admitted → part of Q-1 |
| R-4 | CP0021 UNIT contents | "NOT FOUND IN LOCAL SOURCE" (AP07-D5 HOLD) | 07:24 L69: UNIT_PUBLISH oneOf `UNIT_AND_ALIASES` (unit_id, definition, aliases) / `UNIT_ROLE_AND_PACKAGE` (item_id, unit_id, role, variant_id?, edges, barcode_scheme?, barcode_normalized_key?); candidate tables `mdm.unit_presentation_revision_candidate`, `mdm.unit_package_revision_candidate`; 07:24 RD-030: these two are "not matched to six inspected typed definitions … if absent add narrow two private schemas via native POL review/registration" (OD-A10 conditional) | AP07-D5 is now source-proven missing → unit genesis needs the UNIT family producer → joins E-2 (Q-2) |
| R-5 | C/278 families | E-2: formula_ref, TRADE_SCAN_SCHEME, TRADE_MEASUREMENT_METHOD not admitted | 07:24 L71: six "existing typed definitions" incl. TRADE_SCAN_SCHEME, TRADE_MEASUREMENT_METHOD in E18 store23; RD-029: "Materialize only exact selected family/schema/handler union … Before B02 G (055) / F"; repo 053:547 still admits only APPROVAL and method_version_ref | The source expected this before G; it was not done in B02. Still open → Q-2 |
| R-6 | P03-T01..T32 | text not found | 07:24: absent too; P03-ENG-04 → C22, P03-ENG-17 → C301, "0 source" acceptance IDs, no text | Real-name tests per slice are written here (A5) |
| R-7 | OD-A list | OD-A1..A6 named in README | 06:45 P1 L195–217 / 07:24 L225–247: A1 tracking/expiry per item/class, A2 late paper/offline in closed period, A3 opening population and certifier, A4 contact persons/consent, A5 weighed goods scheme, A6 shop/role/device/action/queue cap and pre-printed book, A7 ratios/category/variant, A8 legal/privacy/retention, A9 forms/series/prints, A10 conditional technical authority, A11 AP06 bridge, A12 later admission | A1–A9 become settings with safe defaults (`b03/design/registry.json`), A10–A12 are not business values (Q-1/Q-2/Q-3) |
| R-8 | `sas.tenant_activation_attestation` | absent; owner NOT FOUND | 07:24: no hits; only T456 `platform_activation_attestation_id` (CHECK NULL in 055) | No change: stays NULL-only (055 disclosed limit g) |

### 3.3 Are E-1 and E-2 already settled?

**E-1 (no B03 evidence pair): NOT SETTLED.**
- 07:24 L77 (opening): "new source-pair proposal not admitted"; "Narrow material approval required if not already covered; no authority inferred."
- 07:24 RD-082 / 06:45 P1 L141: "T271/422 exactly five held pairs … separate exact version admission"; Owner column "Separate held admission".
- 07:24 L111 / L243: OD-A10 "only if exact source coverage missing and material: proposed opening/consent evidence pair …".
- No pair is named anywhere for master retirement, occurrence/dedup (T274 "pair" means two occurrences) or the legacy manifest (HELD 0.26r).
- Repo: `migrations/011_evidence_facts.sql` provenance CHECK admits exactly 3 pairs; T422 XOR has 2 columns.

**E-2 (C/278 family producer): NOT SETTLED.**
- 07:24 RD-029 confirms the gap and the route (/301 → /299 → POL review → /278) but does not list the families and expected it "Before B02 G (055) / F"; repo `053:547` still refuses every family except APPROVAL and method_version_ref.
- 07:24 L85 / L201 and 06:45 P1 L171: formula_ref genesis "if no legitimate first definition path, hold that metric and propose exact narrow additional authority" (OD-A11).
- 07:24 RD-030: the two UNIT branches have no typed definition (OD-A10 conditional). This extends E-2 to unit genesis.

Both go to `b03/reports/MC04_QUESTIONS.md` as one batched prompt. The affected parts stay HELD and the rest is built (README §2).

## 4. Prerequisite receipt (VERIFIED / HELD / NOT_RUN)

| Prerequisite | State | Evidence / re-entry |
|---|---|---|
| G 055 tables T311, T456, T466 present | VERIFIED (source) | `migrations/055_configuration_engine.sql` |
| H 054 `iam.enrolled_device`, `sas.action_work_class` present | VERIFIED (source) | `migrations/054_guards.sql` |
| Q 056 merged | VERIFIED | PR #32 |
| B02 exit | HELD | `package_exit` false; exit_receipt after MC04 final check and Owner approval |
| B03 admission (package_gate A1–A7, Owner C10-DEC) | HELD | not requested (README §1); admission skeleton in the bundle |
| C029 (AP-03 tracking) | HELD | B02 exit record: "Before B03 item writer and B04 lot/B05 production"; item tracking branch built as UNKNOWN only (D-09) |
| C033 (AP-02 replay) | DEFERRED_WITH_REASON | 054 EnrollDevice/RevokeDevice built; ReplayEnvelope is S4 |
| E-1 | HELD (design ACCEPT-MODIFIED) | Q-1 answered 19:53: two candidate pairs; RD-082 held-contract admission required; candidate `b03/candidate/e1_evidence_pairs.sql` (D-48..D-52) |
| E-2 (+ UNIT genesis) | HELD (design ACCEPT-MODIFIED) | Q-2 answered 19:53: five families, each after certified schema, handler, consumer, proof, admission; foundation-style item + K-3 handover (`b03/design/e_reentry.json`, D-53) |
| Independent review of every slice | NOT_RUN | Lead appoints after admission |
| Exact-head CI | NOT_RUN | no CI on this branch (README §6) |
| Full local suite `tests/postgres.py` | run per slice | `b03/reports/STATUS.md` |

## 5. What Step 0 changes in the build plan

1. Evidence-bearing writers (StageOpening, RetireMasterIdentity, RecordConsent, consent_ref, non-empty evidence_ids) are built as refusals 55000 HELD before any write, with the named re-entry (bundle "Safe HOLD").
2. S1R tables are created with zero definitions; RefreshProjection / ReadScopedProjection return UNKNOWN, never zero (AP06 safe HOLD).
3. Unit genesis: the private unit publisher writes only inside a database's live synthetic isolation marker (the 053 precedent for method_version_ref). Outside it: 55000 HELD `UNIT_GENESIS_FAMILY_NOT_ADMITTED`. This lets S3b be proved end to end on synthetic data without admitting an operational unit producer (D-10).
4. Business choices OD-A1..A9 are settings with both directions and the safest default; no value is invented (D-08).
