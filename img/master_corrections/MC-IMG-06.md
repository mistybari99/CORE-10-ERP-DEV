# MC-IMG-06 — img.parity_case unique key (tenant_id, manifest_id, test_key) prevents re-testing a new candidate release

Kind: contradiction · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/160/definition/index_candidates` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `c449c51e7fd56e67d5919787bbfe6d04bac5c1cc764c39c222c7db6edc1b3493`

## Old (exact excerpt)

`/tables/160/definition/index_candidates`

```json
[
 {
  "keys": [
   "tenant_id",
   "manifest_id",
   "test_key"
  ],
  "kind": "unique_candidate",
  "null_semantics": "explicit null policy required; ? marks conditional/potentially nullable key"
 },
 {
  "keys": [
   "tenant_id",
   "manifest_id"
  ],
  "kind": "foreign_key_lookup"
 }
]
```

## New

UNIQUE (tenant_id, manifest_id, candidate_release_id, test_key).

## Reason

With the Master key a test can run only once per baseline for ever; a second candidate release (a fix after a FAIL) could not be
tested. FAIL is retained (the old case stays), the new release gets its own case.

## Implemented and tested in

img/sql/01_img_tables.sql section 3; test IMG-03

## R2 — MC04 ruling 2026-12-08: ADOPT (with note: exact environment identity)

Branch `img/workspace-r2` (base `85d5005`).

The parity case key is now `UNIQUE (tenant_id, manifest_id, candidate_release_id, environment, test_key)`, and the OPEN de-duplication in `api.img_open_parity_case` uses the same exact environment. The same test in two environments is two cases.

Tested in: IMG-03 (img/reports/test_run.json).

Nothing of this item stays HELD.
