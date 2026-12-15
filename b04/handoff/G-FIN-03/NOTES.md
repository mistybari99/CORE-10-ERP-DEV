# G-FIN-03 P · M002 · CODEX_LOCAL

PR [66](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/66) was reviewed
at `3243e345897da7ce94c7844b0888415c1d4966b4` (review 6321688245).
Its workspace merge `804449655ef90c8b250fe6ceb6cecf401760f53c` is the
reconstruction source. Through `02eb24c291632ae66c70564883e0e4d9251cc92f`
only GOAL.md changed. Run from the repository root with that history available.

```sh
python3 -B b04/handoff/G-FIN-03/manifest.py
python3 -B b04/handoff/G-FIN-03/test_manifest.py
python3 -B b04/handoff/G-FIN-03/test_final_set.py
```

## FIN03-P01–05

[Manifest](manifest.json) records the 64 patch files in application order.
Join each target to its original and final SHA-256 and Lead ownership in
`targets`. The candidate hash covers all regular files in the six copied
roots, excluding dependency symlinks. Hash the sorted map of relative path
to file SHA-256 as UTF-8 two-space JSON with final LF. Only the accepted
[runner](../../codex-local/run_pg.py) applies patches, on a fresh export
with zero fuzz. All 11 targets must change, with no additions or removals.
`--generate` rewrites only the index. [Tests](../../reports/G-FIN-03/manifest.log)
check two independent exports and reject stale bases, missing or modified
patches, unexpected files and reordered or damaged manifests. The initial
red was the absent checker. Keep all named cases, ACL/restore, K-3 and
NOT_RUN re-entry in [the earlier handoff](../G-FIN-02/NOTES.md).

## Lead integration boundary at original handoff

Update for PR80 R1. At `92184ad294076a41c8a053e1d802e46a0ed7cd37`,
Q06–Q08 already include 084–102, the 085 union and FIN-M1B-TRE-01.
The comparison below describes the earlier baseline. Preserve that
history and leave forward numbering and integration with Lead.

[Canonical comparison](https://github.com/mistybari99/CORE-10-ERP-DEV/compare/804449655ef90c8b250fe6ceb6cecf401760f53c...1d9cd58bf6930016e1ebe02d8f5afa099c9a3992)
shares 001–066 at 565850d. Canonical 067–078 are UI and 079–083 are
tracking. All 16 lane numbers 067–082 collide. Reconcile Q06 S1–3
first, then Q07 TRE and the remaining prerequisites. Renumber forward.
Union K-3 ownership and approved replacements in governance/B02.json
with existing UI/TR entries. Preserve consecutive function owners for
C301, definition and request changes, fiscal authority and expiry.
Recompute actual catalog, restore counts and source lines. Union fixture,
runner and gate changes with canonical tests and every earlier assertion.
Do not transplant the lane FK total, CI allow-list or cumulative patch
files onto canonical. Lead owns integrated review, candidate CI and
protected release. Run 49155139555 failed before tests. B04 admission
is synthetic only. FIN-M1B-TRE-01 (inactive-marker historical replay
in 077) remains with Lead. No hosted work.

## G2A · detached design checks only

[Vectors](test_final_set.py) use [one empty test database](vector.sql),
toy IDs, opaque digests and one occurrence. Before the constraint the
missing-slot commit [succeeded](../../reports/G-FIN-03/vectors-red.log).
[Afterward](../../reports/G-FIN-03/vectors.log) invalid final sets fail at
COMMIT after a successful marker query. Readback and a rejected duplicate
write across restore exercise the fixture. Native FIN replay, immutable
digest derivation, approval, permissions and competing writers still need
real integration.

* D33-01..05 and M10 use actual S11 ISSUE/RELEASE, exact refs, typed
  effects, authority denials, rollback/races and restore. D33-06 maps
  to B01, B02 request/approval, S1 adoption and S11 W-08..15. Preserve
  006/025/052 receipt branches, 058 reciprocal FKs, 077 historical
  amount text and 079/081 authority checks unchanged.
* M01/M02/M03/M08/M11 cover the detached balanced pair, source and
  summary, missing and wrong lines, complete typed set, rollback and
  restore. M04–07, M09 and remaining native aspects of M01–03/M08/M11
  are HELD for R1 eligibility, real locks, one-use approvals and ordinary
  reversal. M12 includes independent review, source assignments and
  the full Docker/provider and CI gates. No waiver.
* Lead must preserve the existing occurrence serialization and final
  checks on receipt, slot and binding INSERT in 080. Dispatch by trusted
  action/version/branch. Keep both TRE paths intact. 058 still forbids
  journal_id. Only after reviewed R1, Q07 and actual typed storage may
  C46 MANUAL bind one FIN_JOURNAL to the actual journal, exact lines,
  source, approval and enforcement. C47 needs its own approved inverse
  and original slot link. No generic kind admission or second receipt.

Source trace follows [FWD-0008 §§4–5](https://docs.google.com/document/d/1NSvHEAItrzZ_QSpUc_6k0fem2bl9HoEZEj0imNhfYP4/edit)
and [D33](../../design/mc04/B04-D33-TRE.md). C46/C47 are
`0.15-e14-design`, review targets /73 and /81. The latter is FC11,
not ordinary reversal authority. The [subsequent R02 source checks](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/2c3a887404005ec76041c4b89792ca83bfc7b5e8/b04/design/mc04/M001/source.log)
identify the original C46/C47 inputs and open applicability decisions.

**PR80 R1 · MC04_CORRECTION.** The single journal must own all 2–1,000
distinct lines. Each amount must be present and nonzero. The ordered
ID array must match the full set. The detached check also runs when
later transactions change the journal, lines or receipt. See the
[commit and restore cases](../../reports/G-FIN-03/r1-checks.log).
