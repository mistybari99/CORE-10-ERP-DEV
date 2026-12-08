# MC-IMG-02 — B09 exit "no protected data copying": the Master unique key lets another tenant register the same protected source

Kind: contradiction · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/161/definition/index_candidates` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `327b355fe7b80b1c7ff24eb64176fdc49fefccb96cd862202cd0df1ddca246d6`
- JSON pointer `/tables/161/definition/invariant` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `f8b67d3f77a52207bba3095ad7effdbdf98b01306c1c47daabe37cef4c3398c8`

## Old (exact excerpt)

`/tables/161/definition/index_candidates`

```json
[
 {
  "keys": [
   "tenant_id",
   "legacy_key",
   "source_sha"
  ],
  "kind": "unique_candidate",
  "null_semantics": "explicit null policy required; ? marks conditional/potentially nullable key"
 }
]
```

`/tables/161/definition/invariant`

```json
"Protected read-only evidence; not permission to copy or mutate legacy data"
```

## New

Keep the Master unique key (tenant_id, legacy_key, source_sha) and ADD the global constraint
`protected_source_claimed_once UNIQUE (source_sha)`. The writer maps its violation to `23505 protected_source_already_claimed`
without saying which tenant holds it.

## Reason

The invariant is "Protected read-only evidence; not permission to copy or mutate legacy data" and the B09 exit gate is "protected neutral
data isolation, no protected data copying". A tenant-scoped key allows tenant X to register tenant A's protected source identity (a copy).
One protected source identity therefore has exactly one holder, across tenants.

## Implemented and tested in

img/sql/01_img_tables.sql (protected_source_claimed_once); test IMG-06

## R2 — MC04 ruling 2026-12-08: AMEND

Branch `img/workspace-r2` (base `85d5005`).

Kept: tenant key `UNIQUE (tenant_id, legacy_key, source_sha)` and the global `protected_source_claimed_once UNIQUE (source_sha)` (no copy). Added:
- custodian source identity: `source_ref` must be a canonical `custodian:<key>/<path>` (table CHECK and writer);
- canonical hashing: the stored artifact must be, byte for byte, `img.canonical_source_manifest(legacy_key, source_ref, source_sha)` (`img.source_manifest.v1`, LF-terminated `key=value` lines), with the claimed content hash;
- one uniform refusal: every source outcome that does not admit (not canonical, no such artifact, not the canonical manifest, digest mismatch, already held here or in **any** other tenant) returns the same row `(REFUSED, PROTECTED_SOURCE_NOT_ADMITTED, NULL, NULL, NULL, NULL, false)`. The old `23505 protected_source_already_claimed` is gone, so the caller cannot tell whether a source exists elsewhere;
- authority and rate guard: exact-scope authority first (a caller without the grant gets `42501 authority held` and learns nothing); then an actor with 5 refusals in the rolling 24 h of its own tenant is held `42501 protected_source_claim_rate_limited`, even for a valid claim. Each refusal is a tenant-local `img.protected_source_refusal` row with occurrence and audit (D-IMG-26).

Tested in: IMG-01, IMG-06 (img/reports/test_run.json).

Nothing of this item stays HELD.
