# MC-IMG-09 — img.bridge_parity_binding: "include failed, OPEN, NOT_RUN" vs test_receipt_id / result_artifact_digest required

Kind: contradiction · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/464/definition/fields` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `2c5e502626b22d13b388f403300956333a2fbedc321d92d2e943b93337235d5e`
- JSON pointer `/tables/464/definition/invariants` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `9b76e2f237c70d2d3c0d709e4e9d5da741d3383ac9a13a69d0bcc337848de4a0`

## Old (exact excerpt)

`/tables/464/definition/fields`

```json
{
 "id": "uuid required",
 "tenant_id": "uuid required",
 "bridge_proposal_id": "uuid required",
 "parity_case_id": "uuid required",
 "baseline_manifest_id": "uuid required",
 "test_receipt_id": "uuid required",
 "result_artifact_digest": "char(64) required",
 "mapping_digest": "char(64) required",
 "rollback_digest": "char(64) required"
}
```

`/tables/464/definition/invariants`

```json
[
 "Every parity case is from same immutable baseline and exact candidate mapping/release; include failed, OPEN, NOT_RUN; proposal not eligible for activation until mandatory actual proof and separate owner acceptance. Rollback artifact verified independently; no rebrand, write or route switch."
]
```

## New

Keep all nine Master fields as required. ADD `parity_result` (PASS | FAIL) = snapshot of the bound case. The proposal binds the WHOLE
parity set of (manifest, candidate release): a missing case is refused (no cherry-picking), an OPEN or NOT_RUN case blocks the proposal
(23514 parity_case_not_recorded) and FAIL is bound and shown. Whether a proposal may carry a FAIL is the Owner setting `bridge.parity_gate`
(ALL_PASS | ALL_RECORDED), safest default ALL_PASS (MC-IMG-13).

## Reason

An OPEN or NOT_RUN case has no test receipt and no result artifact, so it cannot satisfy two required fields; including it would need
fabricated values. The intent of the invariant (nothing hidden) is kept by the whole-set rule; nothing unverified is presented as evidence.

## Implemented and tested in

img/sql/01_img_tables.sql section 5; api.img_propose_bridge; test IMG-04
