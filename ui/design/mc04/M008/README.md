# M008 · Q08 read contract for independent review

**CODEX_LOCAL · MC06 · 2026-12-14.** Only existing navigation and denials are exercised here. No new product UI, writer, migration, gate, hosted work or release. [Readiness](readiness.log) remains **red**. None of the five candidate results has an accepted producer receipt, authorized reader, result schema or version on this pin.

## Source and scope

- UI lane `c672a49dc64fe66de5bb036e5cf905353394df0e`, [task](../GOAL.md), [status](../../../reports/STATUS.md), [coverage](../../../reports/COVERAGE.json). P1 and `governance/B04.json` inspected read-only at `1d9cd58bf6930016e1ebe02d8f5afa099c9a3992`. [Source blob pins](snapshot.mjs) are checked before execution.
- Q05 `616d94c730c5d9f2b6719c6f1d73c8cdb8011c42` tree `78b2604ede4c10177a406167b88a067c13a996ac` admits synthetic preparation only. Q06 S1–S3 and K-3, Q07 storage, then Q08 reviewed reads still apply. [FIN handoff](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/80) `107a2a62` and M001 `05f11ccb` supply preparation only. No R1 or S7 receipt admission.
- [C references](references.tsv) use the command index in [analyst r3](https://docs.google.com/spreadsheets/d/1dsO9si24dUKMJkVH8vjJHAkR77-ehfzYPY8b013oUi0), cross-checked against the digest-verified Master extract (`03dcc2c461044dea7ce506425d9dee4993f2c1e393bf01a4058bd0f54876298d`), Q05 plan, command tests, UI and P1. 79 names, 70 held, five with provisional lane support, four with no public route under A5 (C137/297/308/309). Counts describe actions, not accepted screens. Separate R02 action numbers from hold IDs such as C029 and C299.
- **Source verification incomplete.** Selected R02 root `8f0e3d24c3e3dc5ad2e861f62dc806a12f127ae40e4d1033f252fe88a7f7012c`. Master pins 06 `3b2ed933eaba2538ca01ea05d1fbbd48b653e13fc4f48ba2981d71c1ee928290`. Two Drive archive reads ended with `Transport closed`. The extract verifies the index and DoD IDs, without the full 06 and UX assignments. Reconcile those originals, amendments, exact read versions and grants before building. No inferred UX sign-off.

## Current routes and obligations

POST `/api/v1/workspace/catalog` with exactly `tenant_id` and `scope_id` UUIDs, verified bound subject, current TENANT root. Server `RELEASED_ONLY` probes executability and each eligible list at this scope. A B04 screen also needs a released writer and its input reads. Show only catalogued facts and controls. Never derive a read grant from a writer, membership alone or the client's selected screen.

| Test | Actual path and scope | Expected result |
| --- | --- | --- |
| Q08-01/02 | `overview` → `POST /api/v1/workspace/status` → `api.ui_workspace_status` | Exact member sees one row, only the [12 named fields](reads.mjs). A foreign or mixed root has no status in the catalog. Direct status returns 403 `not_authorized`, even after a successful probe. |
| Q08-06 | `approval` → `#approval-settings` → `POST /api/v1/approval-settings/overview`, same UUIDs | Keep link. Current settings authority then per-action READ. Only `actions`, own `capabilities` and empty `effect_refs`. Authorized empty list is valid. No grant or foreign root returns 403 `held`. No assumed effective policy. |
| Q08-03/04 | Catalog, status and provisional `b04_books` | Missing session 401, extra field 400, missing probe 503 unavailable. Books unlisted, direct 403. Isolated ALL gives 409 `B04_NOT_ON_CANONICAL`. Compare table counts except session bindings. |
| Q08-05 | Chromium, 320/360/390/411/1280 px × BN/ENG_BNG/EN | Localized overview and approval link, no horizontal overflow, no B04 option or fetch, including after refresh. No new screen for the gallery. |

For each Q08-C case below, the named op is an existing **command** under `POST /api/v1/workspace/`. No result read exists. Expect no screen, authority fact, request or row in the released-only UI. Both current and foreign members calling the op directly receive 403 `held`, reason `NOT_RELEASED`, empty `effect_refs`, no receipt. Only isolated ALL exposes the listed lane reasons. E numbers identify design evidence, never an API version.

| Case / source | Screen / op | Hold and first missing native dependency |
| --- | --- | --- |
| Q08-C46 FIN S1 E4 PostJournal | `b04_ledger` / `b04_post_journal` | `POSTING_NOT_ADMITTED`. Q-1 chart and period, Q-2 approved amount and basis, S1-W2 posting and authorized balanced journal read. UI-13 `b04_books` only covers ENTITY/PERIOD/CHART/PLAN/ACCOUNT/APPROVAL under DefineFiscalPeriod or C231 PublishChartOfAccounts. |
| Q08-C27 INV S4 E16 ReserveStock | `b04_stock` / `b04_reserve_stock` | `STOCK_SOURCE_NOT_ADMITTED`. S4 storage then native S7 goods receipt or C21/22 opening and S4 re-entry. A reservation alone cannot establish stock on hand. |
| Q08-C29 INV S5 E12 ConfirmReceipt | `b04_transfer` / `b04_confirm_receipt` | `STOCK_SOURCE_NOT_ADMITTED`. S4 source, C28 dispatch and destination confirmation with native movement linkage. This is transfer receipt only. |
| Q08-C23 PUR S7 E16 AuthorizePurchase | `b04_purchase` / `b04_authorize_purchase` | `MASTER_CONTRACT_GAP`. Reviewed order basis, eligible quote/supplier, S11 headroom where required. Authorization cannot establish delivery. |
| Q08-C24 PUR S7 E11 RecordReceiptEvidence | `b04_purchase` / `b04_record_receipt_evidence` | `EVIDENCE_PRODUCER_HELD`. S1 posting and C299 issuer/subject/policy evidence pair, order linkage and a single verified INV movement. FIN valuation only with its own basis. |

**Q08 positive cases · NOT_RUN.** For each path require reviewed per-action READ authority, field allowlist and versioned native result at the exact tenant/root, record, source revision and as-of. Reject wrong subject, scope, missing grant, stale source, unknown fields and raw payload leakage on the server. Show pending only from explicit pending facts, unknown for absent or incomplete evidence, HELD for a named dependency, unavailable for an outage. Suppress amounts on those paths. Only complete authorized results may say empty, and only a measured zero may render 0. No computed balance, posting or receipt. Tracking-dependent or unknown tracking stays held until corresponding TR evidence.

Repeat the Q08-05 grid with measured zero, nonzero, true empty, pending, unknown, refusal, outage, reload and scope change after each admission. Prove immutable receipt linkage, replay, concurrent reads during commit, rollback and restore against the native S1/S4/S5/S7 suites (`package_gate.admission.command_tests`). Retain all 25 DoD obligations including configuration/history, authority, audit, linked effects, failure recovery, automated evidence and release suitability. No native DoD closure or full 32-type acceptance here. Independent source and contract review precedes implementation.

[Reproduction and observed local results](RUN.md)
