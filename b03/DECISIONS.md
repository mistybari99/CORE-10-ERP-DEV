# B03 pre-build: technical decisions

Technical choices made by the pre-build thread (README §2). Each is a proposal for the Lead to review at integration; none is an
Owner decision or an MC04 ruling. Business choices are not decided here (they are settings, D-08).

| ID | Decision | Reason |
|---|---|---|
| D-01 | Migration numbers (provisional): S0 none, S1 057, S1R 058, S2 059, S3a 060, S3b 061, S4 062, S5 063. | README §4: one migration per slice from 057, in slice order. S0 has no tables (bundle §2). |
| D-02 | Suites: `tests/b03-<slice>-postgres.mjs` with slice in lower case (`s0`, `s1`, `s1r`, `s2`, `s3a`, `s3b`, `s4`, `s5`). Each prints one JSON receipt and exits non-zero on any failed check. | README §4 naming; same shape as the B02 suites (receipt key per suite). |
| D-03 | K-3 slice names for the handoff: `S1`, `S1R`, `S2`, `S3a`, `S3b`, `S4`, `S5`. A B03 migration replaces no earlier function unless its handoff lists it. | K-3 needs one slice per migration (`tools/b02_gates.py check_function_ownership`). |
| D-04 | B03 writers write RECORDED receipts (`committed_at` NULL, `effect_refs` `[]`) and no `ops.committed_effect_slot` row. No B03 effect kind is admitted in `ops.effect_binding`. | B03 exit gate "no false committed receipt"; T412 "Unsupported kinds HOLD"; 055 DefineAttribute precedent. |
| D-05 | A held part refuses `55000` with `HELD: <REASON_KEY>: <part>; re-entry <condition>` at request validation, before authority, admission, locks or any write. | 055 header pattern; bundle "Safe HOLD": refused before any write, with re-entry. |
| D-06 | E-1 safe hold: evidence-bearing writers refuse 55000; CaptureOccurrence and ResolveDuplicate accept `evidence_ids = []` only and refuse any non-empty list (never silently dropped). | Bundle E-1 Safe HOLD; Q-1. |
| D-07 | E-2 safe hold: S1R tables exist with zero definitions; reads return coverage UNKNOWN, never zero; C/192, C/75 not built. | Bundle AP06 Safe HOLD; Q-2. |
| D-08 | OD-A1..A9 business choices are configuration settings with both directions and a safe default, listed in `b03/design/registry.json`. They are read through the existing G configuration engine (`api.resolve_effective_configuration`); while PublishConfigurationAssignment stays HELD (055 H-55-9) no value can be set, so every consumer applies the safe default (off / approval required / UNKNOWN). No second settings store is created. | Owner rule README §2; MC04 Q-E1 "no second competing registry"; 055 is the configuration owner. |
| D-09 | RegisterItem creates item identity with no tracking choice; tracking for an item resolves UNKNOWN / BLOCKED and is never inferred. The item writer is marked HELD_FOR_ADMISSION on C029. | C029 re-entry text; 10:14 ruling (ITEM/ITEM_CLASS selectors HELD); Q-3. |
| D-10 | Unit genesis: `mdm.unit` gets `synthetic_marker_id` NOT NULL bound to the live synthetic isolation marker; the private publisher writes only under that marker, otherwise 55000 `UNIT_GENESIS_FAMILY_NOT_ADMITTED`. Re-entry migration relaxes the CHECK when Q-2 admits the UNIT families. | 053 precedent (`pol.capability.synthetic_marker_id`, method_version_ref synthetic-isolation-only); no public unit writer (AP07). |
| D-11 | `mdm.conversion` numerator / denominator are `numeric(38,12)`, both `> 0`, scale ≤ 12; stored as the exact rational; non-overlap per (from, to, item-or-global). | AP07-D3; 06:45 P1 L75, L94–95. Overrides TBL `bigint >= 0`. |
| D-12 | Synthetic data only. Every suite creates its own throwaway database, armed through `tests/lib-synthetic-root.mjs` where synthetic trust is needed. | README §6. |
| D-13 | Shared-file changes needed to run the full suite (`tests/postgres.py` wiring, `governance/B02.json` K-3 map, pins in `tools/b02_gates.py`) are made only in the local working copy and delivered as `b03/handoff/<slice>/*.patch`; they are not committed to the shared files. | README §4. |
