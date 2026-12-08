# MC-IMG-13 — business choices without a value in the Master become protected settings with both directions

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/161/definition/invariant` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `f8b67d3f77a52207bba3095ad7effdbdf98b01306c1c47daabe37cef4c3398c8`

## Old (exact excerpt)

`/tables/161/definition/invariant`

```json
"Protected read-only evidence; not permission to copy or mutate legacy data"
```

## New

New table `img.protected_setting` (append-only, per tenant + protected scope + key, expected_seq CAS, actor, authority decision, receipt,
reason) and writer ConfigureImgProtectedSetting (exact-scope grant). Keys, values and safest defaults (no row = default):
- `baseline.rebaseline`: BLOCKED (default) | ALLOWED
- `parity.recorder_separation`: ANOTHER_PERSON (default) | SELF_ALLOWED
- `bridge.parity_gate`: ALL_PASS (default) | ALL_RECORDED

## Reason

Owner standing rule (img/README.md section 2): never invent a value, make each business choice a setting with both directions, and
default to the safest state. These three behaviours are not decided anywhere in the sources.

## Implemented and tested in

img/sql/01_img_tables.sql section 8; api.img_configure_protected_setting; tests IMG-01, IMG-03, IMG-04

## R2 — MC04 ruling 2026-12-08: AMEND (MC04 Part B3)

Branch `img/workspace-r2` (base `85d5005`).

Four versioned protected settings with safe defaults:
- `baseline.rebaseline` BLOCKED | ALLOWED;
- `parity.recorder_separation` ANOTHER_PERSON | SELF_ALLOWED;
- `bridge.parity_gate` ALL_PASS | ALL_RECORDED;
- `protected_setting.second_reviewer` REQUIRED | NOT_REQUIRED_FOR_NON_SAFETY_CHANGE.
Two steps: `api.img_propose_protected_setting` (exact old and new value, scope, `expected_seq`, reason, `change_digest` over the typed payload) then `api.img_configure_protected_setting` (CAS `40001`, one apply per proposal, receipt, configuration receipt, audit). Every **relaxation** (rank 0 → 1) needs a 052 RequestAction whose effect digest is exactly the proposal's `change_digest`, approved by independent reviewers (requester can never review), adopted by the requester; `approval_ref` = the final `pol.review_decision`. The R1 path that relaxed with no review is removed (`42501 relaxation_requires_independent_review`). A tightening needs a second person unless `second_reviewer` was itself relaxed by review.

Tested in: IMG-11, IMG-01, IMG-03, IMG-04 (img/reports/test_run.json).

Nothing of this item stays HELD.
