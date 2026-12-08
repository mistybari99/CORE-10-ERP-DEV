# MC-IMG-11 — setting key `img.bridge` (family of the three CFG-50 dispatches) is absent from the implemented configuration key list

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `master/configuration/07E36R/02_ALL_217_SELECTED_DISPATCHES.json inside img/sources/r02/CORE10_CONTROLLED_BUILD_MASTER_HANDOVER_R02.zip (a5fc3760…)`
- File SHA-256: `0bf28d6b352ad1370143152fd8a7bc75ee57eec7fd202885d465b060e32b27f2`
- JSON pointer `/records/177/family` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `66c780deea3e467ee7bf525c1cfbf7a27fd1f3385fb166b5014532c764055b0d`

## Old (exact excerpt)

`/records/177/family`

```json
"img.bridge"
```

## New

Not added to api.resolve_effective_configuration (migration 055 is not changed here). The IMG protected settings are a separate,
protected registry `img.protected_setting` (MC-IMG-13), readable only through the protected IMG writers. Integration decides whether
`img.bridge` becomes an ordinary configuration family; until then it stays HELD (a protected setting must never be resolvable by an ordinary
configuration read: CP0023 05 OD-08 "excluded from generic search, data snapshots, analysts, support").

## Reason

The family is named by the dispatches but is not among the 59 keys of migrations/055; adding it to the general resolver would expose
protected configuration to ordinary readers.

## Implemented and tested in

img/sql/01_img_tables.sql section 8; test IMG-10 (setting key absent)

## R2 — MC04 ruling 2026-12-08: AMEND

Branch `img/workspace-r2` (base `85d5005`).

`img.bridge` is never served by the general resolver, search, analytics, support or snapshots: no resolver key, no snapshot kind, no view, no publication, no generic or support function that touches img, no app EXECUTE on img helpers, no schema USAGE. The one adapter is the exact-scope `api.img_read_protected_status`; there is no second authority engine (authority = `api._mint_scoped`).

Tested in: IMG-12, IMG-05 (img/reports/test_run.json).

Nothing of this item stays HELD.
