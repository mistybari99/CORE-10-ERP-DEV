# B04-S3 handoff (migration 069, provisional): FIN open items and allocations

> **Sync 2026-12-11 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211):** rebased one way on canonical `565850d` (exact-head CI success; it
> includes `065_b03_e2_family_delta` and `066_b03_tracking_prerequisites`). Provisional B04 numbers now start at 067 (this slice: 069),
> as the Lead's request names. Re-run of the whole suite on that base (SYNC3): exit 0, 16m02s, `b04_s1..s12_postgres = pass`, `validate`
> True, FK total 0/1378, gate unit tests OK. Patches below are regenerated on that base; numbers and FK totals in this note are the
> renumbered ones (FK totals +5 from HW1 at 065).

State: READY_FOR_INTEGRATION as storage with every command HELD. B04 is not admitted. Apply after B04-S2. The Lead assigns the final number.

## Delivered on b04/workspace
- `migrations/067_b04_fin_open_items.sql`:
  - `fin.open_item` and `fin.open_item_allocation`, both physically HELD (`*_unadmitted CHECK (false)`, no write policy, no INSERT grant);
  - one open item per journal line; open item of the line's entity and currency (D-17); amounts > 0; one allocation per (tenant,
    occurrence, slot) (G5);
  - no over-allocation and no over-reversal, checked under a per-open-item advisory lock (D-18); a reversal names a forward allocation of the
    same item and is never itself reversed; no stored balance;
  - HELD stubs `api.recognize_receivable`, `api.allocate_open_item`, `api.reverse_tender_allocation`; K-1 MONETARY HELD at 069; no K-5.
- `tests/b04-s3-postgres.mjs` (O-01..O-06).

## What is proven (local, synthetic, throwaway PostgreSQL 17, pinned image)
- O-01..O-04: structure, 8 validated and indexed FKs, no writer, HELD before authority with exact re-entry, unbound 42501, direct writes refused.
- O-05: **hold_lifted_preview, acceptance:false** (D-14). Four holds dropped in one rolled-back transaction (journal, journal line, open item,
  allocation). A balanced journal names the REAL PostJournal policy version; the open item names a REAL party created by the B03 RegisterParty
  writer. Every refusal listed in the suite header is observed; a reversal frees its amount; outstanding is derived (40 and 0). Nothing survives.

## NOT_RUN (O-06, re-entry named in the suite)
Recognition from a certified basis (C024), allocation of a verified tender, the cross-session race under the D-18 lock, replay / conflict,
the PAY line delegation. Re-entry: B04 admission with the Q-2 journal routes (MC04 combined ruling 2026-12-11); an admitted certified recognition basis kind; B04 S8 tender writer with the
FIN_OPEN_ITEM_ALLOCATION effect kind (K-3 handover on 058).

## Shared-file patches (not committed to the shared files)
Apply after `b04/handoff/S2/*.patch`. Each is generated against the S2 result:
- `governance-k3.patch` — `"069": "B04-S3"`.
- `b02-gates-fk-pin.patch` — restore FK total `0/717` → `0/725` (+8 at 069).
- `b02-fixture.patch` — checked_migrations, changed, FK total.
- `tests-postgres.patch` — the suite entry `('s3','tests/b04-s3-postgres.mjs')`.

## Not changed
No 058 object, no B02 / B03 hold lifted, no workflow, no hosted service. Synthetic data only.
