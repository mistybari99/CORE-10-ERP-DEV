# B04-S1 handoff (migration 067, provisional): FIN ledger core

> **Sync 2026-12-11 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211):** rebased one way on canonical `565850d` (exact-head CI success; it
> includes `065_b03_e2_family_delta` and `066_b03_tracking_prerequisites`). Provisional B04 numbers now start at 067 (this slice: 067),
> as the Lead's request names. Re-run of the whole suite on that base (SYNC3): exit 0, 16m02s, `b04_s1..s12_postgres = pass`, `validate`
> True, FK total 0/1378, gate unit tests OK. Patches below are regenerated on that base; numbers and FK totals in this note are the
> renumbered ones (FK totals +5 from HW1 at 065).

State: READY_FOR_INTEGRATION as storage with every command HELD. B04 is not admitted. The Lead takes this slice only after B03 exits and a
B04 admission gate passes, and assigns the final number.

## Delivered on b04/workspace
- `migrations/065_b04_fin_ledger_core.sql`: schema `fin`; `fin.fiscal_period`, `fin.account`, `fin.account_plan`,
  `fin.fx_rate_version`, `fin.journal`, `fin.journal_line` with the Master invariants as constraints and triggers; two private
  synthetic publishers; four HELD public stubs; K-1 rows (HELD x4).
- `tests/b04-s1-postgres.mjs` (F-01..F-10), `tests/lib-b04.mjs` (the B03 harness plus a `beforePin` hook, D-12).

## What is proven (local, synthetic, throwaway PostgreSQL 17, pinned image)
- F-01/F-02: exact structure. FORCE RLS, append-only, no client or PUBLIC privilege, every FK indexed and validated, the HELD
  `*_unadmitted CHECK (false)`, marker-bound masters. MC04 combined ruling 2026-12-11: Q-2 journal shape
  (`posting_route` SUBLEDGER | MANUAL, `posting_basis_request_id` → `pol.action_request` for MANUAL only, basis digest required) and Q-3
  `journal_line.dimension_ref` NULL-only with no FK (CLOSED_OPTIONAL_LINK, C037).
- F-03: the only writers of `fin.*` are the two private publishers (definer-only).
- F-04: PostJournal / ReverseJournal / PublishChartOfAccounts / PublishFXRate are HELD 55000 before authority, with nothing written;
  unbound 42501.
- F-05/F-06: the publishers are HELD unarmed and work only under the live synthetic marker, with every refusal writing nothing.
- F-07: history and direct writes are refused.
- F-08: **hold_lifted_preview, acceptance:false** (D-14). In a rolled-back transaction with only `journal_unadmitted` and
  `journal_line_unadmitted` dropped, and the journal naming a REAL PostJournal policy version (B02 pipeline):
  - G1: balanced at commit; unbalanced, one-line and no-line journals refused;
  - one side per line; FX > 0; account and period of the journal's entity; account ACTIVE; period OPEN and covering posted_at;
  - G5: duplicate effect slot refused;
  - no line appended after posting; reversal link rules; immutability; cross-tenant FK;
  - Q-2/Q-3: MANUAL without its request, SUBLEDGER with a request, unknown route, no digest, a request of another tenant or none,
    and a non-NULL `dimension_ref` are each refused by their named constraint; a MANUAL journal naming a real same-tenant request is
    accepted by storage (approval and digest checks belong to the HELD writer).
- F-10: Q-1(a) fixture terms: marker death and a copied / restored database (marker attested for another database, simulated in a
  rolled-back transaction) both make the publishers refuse 55000 and hide every synthetic period and account; a publish writes only its
  own row (no receipt, audit, occurrence or effect); no K-1 / K-5 row and no client EXECUTE for the fixtures.

## NOT_RUN (re-entry named in the suite, F-09)
Committed posting, G4 inside a writer, replay and conflict, the C024 negatives, and pg_dump restore equivalence of posted journals (C006).
Re-entry: B04 admission with the Q-2 routes (private `api._post_native_journal` for subledger writers; manual PostJournal bound to an
approved `pol.action_request`) over a native fiscal period and chart version (Q-1(b)); the first owning journal writer opens FIN_JOURNAL on 058
with its K-3 handover.

## HELD (refused before any write)
- PostJournal, ReverseJournal: `POSTING_NOT_ADMITTED` (Q-2 ruled, not admitted; C024, C025, C037).
- PublishChartOfAccounts: `ACCOUNT_DEFINITION_FAMILY_NOT_ADMITTED` (Q-1(b): CHART_OF_ACCOUNTS B04 FIN successor, not admitted).
- PublishFXRate: `FX_SOURCE_EVIDENCE_NOT_ADMITTED` (C/299 HELD in 058).
- Fiscal period and account genesis outside the live synthetic marker: `*_GENESIS_NOT_ADMITTED` (Q-1(b): DefineFiscalPeriod and
  PublishChartOfAccounts are the native producers, designed in `b04/design/Q1_FIN_GENESIS.md`, built at admission).

## Shared-file patches (not committed to the shared files)
Apply on canonical `565850d` (B03 merged, with the B03 held work 065/066), in this order. Each is generated against the result of the one before it:
- `governance-k3.patch` — K-3 map `"067": "B04-S1"` (D-13).
- `b02-gates-fk-pin.patch` — restore FK total `0/684` → `0/708` (+24 at 067: 23 Master FKs and the Q-2 journal → pol.action_request FK).
- `b02-fixture.patch` — `tests/fixtures/b02_receipt_valid.json`: checked_migrations, changed, FK total.
- `tests-postgres.patch` — the B04 slice loop (receipt key `b04_slices_postgres`, NOT_RUN with re-entry required).
- `b02-profile-ledger-schema.patch` — `tests/b02-profile-activation-postgres.mjs` expects `ledger_schemas: "fin"` (was `""`). Its
  census lists ledger schemas "so a later one is counted" (`fin` is one); the B02 invariant is unchanged: `ledger_rows` stays 0. The same
  value is pinned in `b02-gates-fk-pin.patch` (gate) and `b02-fixture.patch` (receipt fixture). Without it the full suite fails at the
  profile-activation step (observed on the first S1 run).

## K-2 (support tables)
None: all six tables are Master tables. Their additions are recorded in the DECISIONS entries, not as new support tables:
- D-06: `synthetic_marker_id` on fiscal_period and account (the 061 precedent);
- D-07: physical holds;
- D-10: review_id NULL-only.

## Not changed
- No 058 object: no effect kind is opened.
- No B02 or B03 hold is lifted.
- No workflow, schedule, locale key, hosted or paid service.
- Synthetic data only.
