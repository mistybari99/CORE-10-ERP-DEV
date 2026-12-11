# B04-S2 handoff (migration 068, provisional): FIN period close and reopen

> **Sync 2026-12-11 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211):** rebased one way on canonical `565850d` (exact-head CI success; it
> includes `065_b03_e2_family_delta` and `066_b03_tracking_prerequisites`). Provisional B04 numbers now start at 067 (this slice: 068),
> as the Lead's request names. Re-run of the whole suite on that base (SYNC3): exit 0, 16m02s, `b04_s1..s12_postgres = pass`, `validate`
> True, FK total 0/1378, gate unit tests OK. Patches below are regenerated on that base; numbers and FK totals in this note are the
> renumbered ones (FK totals +5 from HW1 at 065).

State: READY_FOR_INTEGRATION as storage with both commands HELD. B04 is not admitted. Apply after B04-S1. The Lead assigns the final number.

## Delivered on b04/workspace
- `migrations/066_b04_fin_period_close.sql`:
  - `fin.close_snapshot` and `fin.period_reopen`, both physically HELD (`*_unadmitted CHECK (false)`, no write policy, no INSERT grant);
  - the reconciliation reference kind is the one its FK enforces (D-15); one snapshot per (tenant, entity, period, version); one reopen per
    snapshot (D-16); a snapshot names a period of its own entity; a reopen names a snapshot of its own period;
  - HELD public stubs `api.close_period`, `api.reopen_period`; K-1 rows HELD at 068 (NONMONETARY); no K-5 row.
- `tests/b04-s2-postgres.mjs` (P-01..P-06).

## What is proven (local, synthetic, throwaway PostgreSQL 17, pinned image)
- P-01: structure, FORCE RLS, append-only, no client / PUBLIC / definer write, the named constraints, every FK indexed.
- P-02: no function writes either table; fiscal_period keeps its single 067 publisher and triggers.
- P-03: ClosePeriod / ReopenPeriod HELD 55000 before authority with the exact re-entry; unbound 42501; malformed 23514; K-1 HELD.
- P-04: app role 42501; UPDATE / DELETE / TRUNCATE refused; the owner hits the physical hold.
- P-05: **hold_lifted_preview, acceptance:false** (D-14). A snapshot names a REAL evidence receipt (B02 evidence fixture chain) and a reopen
  names a REAL review decision (B02 policy pipeline). Wrong entity period, wrong kind, bad hash, duplicate version, foreign or unknown receipt,
  reopen of another period's snapshot, second reopen, empty or padded reason, unknown review, cross-tenant snapshot: refused. A CLOSED
  period refuses a journal (067 close lock). Nothing survives.

## NOT_RUN (P-06, re-entry named in the suite)
Committed close (trial-balance hash recomputed from posted lines), close vs concurrent posting, the period state transition, reopen by an
independent reviewer (C045), superseded-report marking. Re-entry: B04 admission with the Q-2 journal routes (MC04 combined ruling 2026-12-11); an admitted certified-reconciliation receipt producer (B04
S9 or an MC04 ruling); the ClosePeriod writer with its K-3 handover of the 067 fiscal_period history trigger.

## Shared-file patches (not committed to the shared files)
Apply after `b04/handoff/S1/*.patch`. Each is generated against the S1 result:
- `governance-k3.patch` — `"068": "B04-S2"`.
- `b02-gates-fk-pin.patch` — restore FK total `0/708` → `0/717` (+9 at 068).
- `b02-fixture.patch` — checked_migrations, changed, FK total.
- `tests-postgres.patch` — the suite entry `('s2','tests/b04-s2-postgres.mjs')`.

## Not changed
No 058 object, no B02 / B03 hold lifted, no workflow, no hosted service. Synthetic data only.
