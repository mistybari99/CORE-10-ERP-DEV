# B04 pre-build — technical decisions

Each entry: the choice, why, and what would undo it. Business choices are not decided here; they become settings with the safest
default. Questions that need an MC04 ruling are in `b04/reports/MC04_QUESTIONS.md`.

- **D-01 Base and sync.** `b04/workspace` from `origin/b03/workspace` `c492456`, then canonical `5aa7c36` merged one-way (`1108f7c`).
  Canonical wins for 058–063, their suites and `tests/lib-b03.mjs`; the b03 version is kept for S5 (064) and the `b03/` records.
  Exact-head CI: run 48544746008 on `5a7d550`, whose tree equals `5aa7c36`'s (the tree-identity convention B03 used).
- **D-02 Numbering.** Provisional migrations 065 onward, one per slice, in SLICE_PLAN order. The Lead renumbers.
- **D-03 Forward links.** C1 default for nullable columns (CLOSED_OPTIONAL_LINK, NULL-only CHECK, no FK). Required columns: HELD,
  table `CHECK (false)`, pending Q-4. Variant columns NULL-only (C032). `lot_id` NULL with the lot branch HELD (C029).
- **D-04 Opening an effect kind.** 058 makes every kind refuse (trigger `guard_b03_effect_producer`, function
  `ops.guard_b03_effect_insert`) and every typed binding column NULL-only. A B04 slice that owns a kind: (1) drops that kind's
  `effect_binding_unadmitted_<col>` CHECK and adds the composite FK to its table; (2) replaces the producer trigger on the three 058
  tables with one B04 guard that admits only the kinds opened so far and only from `c10_definer`. Both touch 058 objects: K-3
  handover 058 → B04 slice, delivered as `b04/handoff/<slice>/governance-K3.patch`. The B03 function is left in place (not replaced),
  only its trigger is swapped, so 058's code is unchanged.
- **D-05 Private engines.** A posting engine is a private `api._…` definer function (no app or PUBLIC EXECUTE), reached only from an
  owning writer in the same transaction. No nested public dispatch (E14).
- **D-06 Synthetic fixtures for FIN masters.** Pending Q-1(a): `api._publish_synthetic_fiscal_period` and
  `api._publish_synthetic_account` follow 061's `api._publish_synthetic_unit` (live synthetic marker, definer-only, no receipt). If MC04
  rejects Q-1(a), they are removed before integration and the S1 positive tests become HELD.
