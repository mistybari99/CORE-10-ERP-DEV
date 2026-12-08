# MC-IMG-12 — 07E35R 03_PROTECTED_ACTIVATION_ATTESTATION has no IMG_BRIDGE binding

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `master/closure/07E35R/03_PROTECTED_ACTIVATION_ATTESTATION.json inside img/sources/r02/CORE10_CONTROLLED_BUILD_MASTER_HANDOVER_R02.zip (a5fc3760…)`
- File SHA-256: `11122e7d4c947f8977360658e5fa2a2c518cbb4e0d5abe712262c6ff3358e713`
- JSON pointer `/four_exact_source_bindings` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `2a7b4010e194f426dfe5abdc8bc0097c79af661de47efdfee969daed8ea6f42d`

## Old (exact excerpt)

`/four_exact_source_bindings`

```json
[
 {
  "dispatch_id": "CFG-49-ConfigureProviderConnection",
  "source_table": "sas.activation_scope_registry",
  "receipt_field": "ops.configuration_consumption_receipt.platform_activation_attestation_id",
  "private_table": "sas.tenant_activation_attestation",
  "private_source_fk": "registered_scope_id",
  "scope": "Same tenant, no raw platform projection",
  "runtime": "DENY_NO_BUILD"
 },
 {
  "dispatch_id": "CFG-49-ConfigureProviderConnection",
  "source_table": "sas.platform_activation_review",
  "receipt_field": "ops.configuration_consumption_receipt.platform_activation_attestation_id",
  "private_table": "sas.tenant_activation_attestation",
  "private_source_fk": "platform_review_id",
  "scope": "Same tenant, no raw platform projection",
  "runtime": "DENY_NO_BUILD"
 },
 {
  "dispatch_id": "CFG-49-PublishChannelPage",
  "source_table": "sas.activation_scope_registry",
  "receipt_field": "ops.configuration_consumption_receipt.platform_activation_attestation_id",
  "private_table": "sas.tenant_activation_attestation",
  "private_source_fk": "registered_scope_id",
  "scope": "Same tenant, no raw platform projection",
  "runtime": "DENY_NO_BUILD"
 },
 {
  "dispatch_id": "CFG-49-PublishChannelPage",
  "source_table": "sas.platform_activation_review",
  "receipt_field": "ops.configuration_consumption_receipt.platform_activation_attestation_id",
  "private_table": "sas.tenant_activation_attestation",
  "private_source_fk": "platform_review_id",
  "scope": "Same tenant, no raw platform projection",
  "runtime": "DENY_NO_BUILD"
 }
]
```

## New

No change to 07E35R here. IMG_BRIDGE activation stays HELD: `api.img_request_bridge_activation` always refuses with
`55000 HELD: IMG_BRIDGE_LANE_HELD`, the 020/044 lane producer refuses IMG_BRIDGE, and the protected read reports activation_eligible = false.
Re-entry: an IMG_BRIDGE attestation binding in 07E35R, Owner IMG GO (OD-08), B09 exit evidence, CORE 10 Lead integration.

## Reason

The attestation file (sha256 11122e7d…) covers CFG-49 ConfigureProviderConnection / PublishChannelPage only; the IMG_BRIDGE lane has
no attestation and no producer anywhere in the Master (09 contract seven_lanes route null).

## Implemented and tested in

api.img_request_bridge_activation; test IMG-10

## R2 — MC04 ruling 2026-12-08: ADOPT

Branch `img/workspace-r2` (base `85d5005`).

No change: IMG_BRIDGE stays HELD; `api.img_request_bridge_activation` always `55000 HELD`; no activation producer.

Tested in: IMG-10 (img/reports/test_run.json).

Stays HELD: IMG_BRIDGE activation (unchanged HELD).
