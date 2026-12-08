# MC-IMG-14 — CFG-50 dispatches bind img.bridge_proposal as the basis of RegisterBaselineEvidence and RecordParityEvidence

Kind: contradiction · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `master/configuration/07E36R/02_ALL_217_SELECTED_DISPATCHES.json inside img/sources/r02/CORE10_CONTROLLED_BUILD_MASTER_HANDOVER_R02.zip (a5fc3760…)`
- File SHA-256: `0bf28d6b352ad1370143152fd8a7bc75ee57eec7fd202885d465b060e32b27f2`
- JSON pointer `/records/177/source_bindings` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `2ecc509306e1d18ad309f718d487c858dda3bf7db27707c35d981c7ef25c31a4`
- JSON pointer `/records/179/source_bindings` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `2ecc509306e1d18ad309f718d487c858dda3bf7db27707c35d981c7ef25c31a4`

## Old (exact excerpt)

`/records/177/source_bindings`

```json
[
 {
  "table": "img.bridge_proposal",
  "scope": "TENANT_SCOPED",
  "row_identity": [
   "tenant_id",
   "id"
  ],
  "observed_version_fields": [
   "version",
   "state"
  ],
  "selected_columns": [
   "manifest_id",
   "mapping_artifact_id",
   "approval_ref",
   "state"
  ],
  "excluded_sensitive_columns": [],
  "role": "VERSION_OR_VERIFIED_BASIS",
  "snapshot_rule": "Server canonical projection of only necessary authorized columns, type-aware decimal/UTC, sorted keys, immutable schema version+digest. For mutable row use locked row version plus encrypted minimal historical projection; current FK alone never proves past values. For immutable row use exact id+published version/digest. Redact secrets, sensitive fields, tenant-private identities from public results; no unknown legacy backfill.",
  "binding_disposition": "TYPED_MEMBER_CANDIDATE",
  "storage": "img.protected_configuration_source_member"
 },
 {
  "table": "img.parity_case",
  "scope": "TENANT_SCOPED",
  "row_identity": [
   "tenant_id",
   "id"
  ],
  "observed_version_fields": [
   "version",
   "state",
   "artifact_hash"
  ],
  "selected_columns": [
   "version",
   "manifest_id",
   "state"
  ],
  "excluded_sensitive_columns": [],
  "role": "VERSION_OR_VERIFIED_BASIS",
  "snapshot_rule": "Server canonical projection of only necessary authorized columns, type-aware decimal/UTC, sorted keys, immutable schema version+digest. For mutable row use locked row version plus encrypted minimal historical projection; current FK alone never proves past values. For immutable row use exact id+published version/digest. Redact secrets, sensitive fields, tenant-private identities from public results; no unknown legacy backfill.",
  "binding_disposition": "TYPED_MEMBER_CANDIDATE",
  "storage": "img.protected_configuration_source_member"
 },
 {
  "table": "img.protected_baseline_manifest",
  "scope": "TENANT_SCOPED",
  "row_identity": [
   "tenant_id",
   "id"
  ],
  "observed_version_fields": [
   "version",
   "state",
   "artifact_hash",
   "source_sha"
  ],
  "selected_columns": [
   "version",
   "source_ref",
   "state"
  ],
  "excluded_sensitive_columns": [],
  "role": "VERSION_OR_VERIFIED_BASIS",
  "snapshot_rule": "Server canonical projection of only necessary authorized columns, type-aware decimal/UTC, sorted keys, immutable schema version+digest. For mutable row use locked row version plus encrypted minimal historical projection; current FK alone never proves past values. For immutable row use exact id+published version/digest. Redact secrets, sensitive fields, tenant-private identities from public results; no unknown legacy backfill.",
  "binding_disposition": "TYPED_MEMBER_CANDIDATE",
  "storage": "img.protected_configuration_source_member"
 }
]
```

`/records/179/source_bindings`

```json
[
 {
  "table": "img.bridge_proposal",
  "scope": "TENANT_SCOPED",
  "row_identity": [
   "tenant_id",
   "id"
  ],
  "observed_version_fields": [
   "version",
   "state"
  ],
  "selected_columns": [
   "manifest_id",
   "mapping_artifact_id",
   "approval_ref",
   "state"
  ],
  "excluded_sensitive_columns": [],
  "role": "VERSION_OR_VERIFIED_BASIS",
  "snapshot_rule": "Server canonical projection of only necessary authorized columns, type-aware decimal/UTC, sorted keys, immutable schema version+digest. For mutable row use locked row version plus encrypted minimal historical projection; current FK alone never proves past values. For immutable row use exact id+published version/digest. Redact secrets, sensitive fields, tenant-private identities from public results; no unknown legacy backfill.",
  "binding_disposition": "TYPED_MEMBER_CANDIDATE",
  "storage": "img.protected_configuration_source_member"
 },
 {
  "table": "img.parity_case",
  "scope": "TENANT_SCOPED",
  "row_identity": [
   "tenant_id",
   "id"
  ],
  "observed_version_fields": [
   "version",
   "state",
   "artifact_hash"
  ],
  "selected_columns": [
   "version",
   "manifest_id",
   "state"
  ],
  "excluded_sensitive_columns": [],
  "role": "VERSION_OR_VERIFIED_BASIS",
  "snapshot_rule": "Server canonical projection of only necessary authorized columns, type-aware decimal/UTC, sorted keys, immutable schema version+digest. For mutable row use locked row version plus encrypted minimal historical projection; current FK alone never proves past values. For immutable row use exact id+published version/digest. Redact secrets, sensitive fields, tenant-private identities from public results; no unknown legacy backfill.",
  "binding_disposition": "TYPED_MEMBER_CANDIDATE",
  "storage": "img.protected_configuration_source_member"
 },
 {
  "table": "img.protected_baseline_manifest",
  "scope": "TENANT_SCOPED",
  "row_identity": [
   "tenant_id",
   "id"
  ],
  "observed_version_fields": [
   "version",
   "state",
   "artifact_hash",
   "source_sha"
  ],
  "selected_columns": [
   "version",
   "source_ref",
   "state"
  ],
  "excluded_sensitive_columns": [],
  "role": "VERSION_OR_VERIFIED_BASIS",
  "snapshot_rule": "Server canonical projection of only necessary authorized columns, type-aware decimal/UTC, sorted keys, immutable schema version+digest. For mutable row use locked row version plus encrypted minimal historical projection; current FK alone never proves past values. For immutable row use exact id+published version/digest. Redact secrets, sensitive fields, tenant-private identities from public results; no unknown legacy backfill.",
  "binding_disposition": "TYPED_MEMBER_CANDIDATE",
  "storage": "img.protected_configuration_source_member"
 }
]
```

## New

records[177] CFG-50-RegisterBaselineEvidence: source binding = img.protected_baseline_manifest (the row it registers,
ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY). records[179] CFG-50-RecordParityEvidence: img.parity_case (postcondition) +
img.protected_baseline_manifest (VERSION_OR_VERIFIED_BASIS). records[178] CFG-50-ProposeBridge keeps img.bridge_proposal and adds the
manifest, the certified scope binding and every bridge_parity_binding row. This is what img._config_receipt writes.

## Reason

RegisterBaselineEvidence's own guard says "bridge proposal need not and cannot already exist" and RecordParityEvidence's says "Do not
require approved bridge as prerequisite"; a basis that cannot exist makes both dispatches unexecutable. The three records carry an identical
copy of the ProposeBridge binding.

## Implemented and tested in

img._config_receipt; test IMG-09

## R2 — MC04 ruling 2026-12-08: ADOPT

Branch `img/workspace-r2` (base `85d5005`).

No change beyond R1: each CFG-50 dispatch binds its own produced row, not `img.bridge_proposal`.

Tested in: IMG-09 (img/reports/test_run.json).

Nothing of this item stays HELD.
