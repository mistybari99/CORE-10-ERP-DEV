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
