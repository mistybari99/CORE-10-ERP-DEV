# MC-IMG-10 — img.protected_configuration_receipt / source_member: no member count, open dispatch key, unbounded refs

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/465/definition/fields` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `2d71ebbc8521ee2b8ff65441ce0c87482d37d5838eb2fd6bc71450169af6db4c`
- JSON pointer `/tables/468/definition/fields` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `d79b42e4b96fcb6eca2da10b8db959853ad1a564ecc1d5efa4e664db4aadb5b2`

## Old (exact excerpt)

`/tables/465/definition/fields`

```json
{
 "id": "uuid required",
 "tenant_id": "uuid required",
 "scope_id": "uuid required",
 "command_receipt_id": "uuid required",
 "protected_binding_id": "uuid optional",
 "baseline_manifest_id": "uuid optional",
 "custodian_decision_id": "uuid required",
 "dispatch_key": "text required",
 "decision_ordinal": "bigint required",
 "source_manifest_digest": "char(64) required",
 "postcondition_digest": "char(64) required"
}
```

`/tables/468/definition/fields`

```json
{
 "id": "uuid required",
 "tenant_id": "uuid required",
 "receipt_id": "uuid required",
 "member_ordinal": "bigint required",
 "source_kind": "text required",
 "role": "enum(VERSION_OR_VERIFIED_BASIS,ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY,SUPPORTING_FACT_OR_OUTPUT) required",
 "observed_version_digest": "char(64) required",
 "projection_digest": "char(64) required",
 "projection_schema_key": "text required",
 "observed_at": "timestamptz required",
 "effective_at": "timestamptz required",
 "source_snapshot_ref": "text required",
 "snapshot_provenance_id": "uuid required",
 "img_protected_baseline_manifest_id": "uuid optional",
 "img_parity_case_id": "uuid optional",
 "img_bridge_proposal_id": "uuid optional",
 "img_bridge_parity_binding_id": "uuid optional",
 "img_protected_scope_binding_id": "uuid optional"
}
```

## New

protected_configuration_receipt: ADD `member_count` (1..2100) and `created_at`; `dispatch_key` CHECK IN the three CFG-50 dispatches plus
the four candidate dispatches IMG-CAND-ProposeProtectedScopeBinding / -CertifyProtectedScopeBinding / -RevokeProtectedScopeBinding /
-OpenParityCase; `custodian_decision_id` = the writer's own iam.scope_decision (ALLOW at the same scope).
source_member: `source_kind` CHECK IN the five img tables, exactly one img FK non-null and equal to the discriminant, `projection_schema_key`
'img.<table>.projection.v1', `source_snapshot_ref` server-assigned 'img-snap:<receipt>:<ordinal>' (never a client URL),
`snapshot_provenance_id` = the provenance of the artifact that evidences the member.

## Reason

Without a count a deleted or missing member is undetectable; the open text columns admit client-supplied URLs or unknown kinds.

## Implemented and tested in

img/sql/01_img_tables.sql sections 6-7; img._config_receipt; test IMG-09

## R2 — MC04 ruling 2026-12-08: AMEND

Branch `img/workspace-r2` (base `85d5005`).

- Closed dispatch list includes `IMG-CAND-ProposeImgProtectedSetting` and `IMG-CAND-ConfigureImgProtectedSetting`; a post-check trigger binds dispatch to the receipt action and the authority decision to the same action and scope;
- closed member schema: `projection_schema_key = source_kind || '.projection.v1'`, member kinds closed (incl. the two setting kinds), contiguous ordinals ≤ member_count;
- one configuration receipt per writer call: `UNIQUE (tenant_id, command_receipt_id)` and `UNIQUE (tenant_id, custodian_decision_id)`, `decision_ordinal = 1`;
- snapshot ids assigned by the server: `source_snapshot_ref` is a generated column (`img-snap:<receipt>:<ordinal>`), not a writer input.

Tested in: IMG-09 (img/reports/test_run.json).

Nothing of this item stays HELD.
