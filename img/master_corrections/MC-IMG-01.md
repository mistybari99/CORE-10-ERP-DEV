# MC-IMG-01 — img.protected_baseline_manifest has no protected scope, no stored-artifact link and no receipt

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/161/definition/columns` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `63e88192e36ce6523bb1b38085d2d1a9e61312f29cc5319703adf93122902328`
- JSON pointer `/tables/161/definition/foreign_keys` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `18381d5d73407511691892c9c4a170bbb02b8ed1bde4700f08469f3551b7e0c5`

## Old (exact excerpt)

`/tables/161/definition/columns`

```json
[
 {
  "name": "id",
  "type": "id",
  "required": true,
  "sql_type": "uuid",
  "validation": {
   "type": "string",
   "format": "uuid"
  }
 },
 {
  "name": "tenant_id",
  "type": "id",
  "required": true,
  "sql_type": "uuid",
  "validation": {
   "type": "string",
   "format": "uuid"
  }
 },
 {
  "name": "version",
  "type": "int",
  "required": true,
  "sql_type": "bigint",
  "validation": {
   "type": "integer",
   "minimum": 0
  }
 },
 {
  "name": "created_at",
  "type": "time",
  "required": true,
  "sql_type": "timestamptz",
  "validation": {
   "type": "string",
   "format": "date-time"
  }
 },
 {
  "name": "updated_at",
  "type": "time",
  "required": true,
  "sql_type": "timestamptz",
  "validation": {
   "type": "string",
   "format": "date-time"
  }
 },
 {
  "name": "source_ref",
  "type": "text",
  "required": true,
  "sql_type": "text",
  "validation": {
   "type": "string",
   "minLength": 1,
   "maxLength": 4000
  }
 },
 {
  "name": "source_sha",
  "type": "hash",
  "required": true,
  "sql_type": "char(64)",
  "validation": {
   "type": "string",
   "pattern": "^[0-9a-f]{64}$"
  }
 },
 {
  "name": "artifact_hash",
  "type": "hash",
  "required": true,
  "sql_type": "char(64)",
  "validation": {
   "type": "string",
   "pattern": "^[0-9a-f]{64}$"
  }
 },
 {
  "name": "legacy_key",
  "type": "key",
  "required": true,
  "sql_type": "text",
  "validation": {
   "type": "string",
   "minLength": 1,
   "maxLength": 160,
   "pattern": "^[A-Za-z0-9_.:/-]+$"
  }
 },
 {
  "name": "state",
  "type": "key",
  "required": true,
  "sql_type": "text",
  "validation": {
   "type": "string",
   "minLength": 1,
   "maxLength": 160,
   "pattern": "^[A-Za-z0-9_.:/-]+$"
  }
 }
]
```

`/tables/161/definition/foreign_keys`

```json
[
 {
  "column": "tenant_id",
  "target": "sas.tenant",
  "target_key": "id",
  "columns": [
   "tenant_id"
  ],
  "target_columns": [
   "id"
  ],
  "delete_rule": "RESTRICT",
  "deferrable": "INITIALLY IMMEDIATE; defer only certified atomic provisioning cycle"
 }
]
```

## New

Keep all ten Master columns unchanged in name and type. ADD:
- `scope_id uuid NOT NULL`, FK (tenant_id, scope_id) -> iam.scope_registry(tenant_id, id); the writer requires scope_kind = BUSINESS.
- `artifact_id uuid NOT NULL`, FK (tenant_id, artifact_id, artifact_hash) -> ops.evidence_artifact(tenant_id, id, content_hash).
- `command_receipt_id uuid NOT NULL`, FK -> ops.command_receipt(tenant_id, id), UNIQUE (tenant_id, command_receipt_id).
- `registered_by uuid NOT NULL` -> iam.principal(id).
- UNIQUE (tenant_id, id, scope_id) (target of the scope-coupled FKs of the other IMG tables).
NARROW: `version` = 1 and `updated_at` = `created_at` (the Master's own mutation rule: "Immutable posted facts").

## Reason

The writer contract says "Resolve protected scope and approved source identity, source SHA and artifact bytes" and the R130 sequence is
custodian -> baseline -> scope binding. The table has no scope column, so "exact protected business and scope, same original manifest"
(img.protected_scope_binding invariant) cannot be checked; artifact_hash is a bare hash, so "artifact bytes" are not proven to exist; and no
receipt or actor makes the registration attributable. Additions only; nothing of the Master is removed.

## Implemented and tested in

img/sql/01_img_tables.sql section 1; api.img_register_baseline_evidence; tests IMG-00, IMG-01

## R2 — MC04 ruling 2026-12-08: ADOPT

Branch `img/workspace-r2` (base `85d5005`).

No change needed beyond R1. Kept: scope_id (BUSINESS scope), artifact_id → ops.evidence_artifact, command_receipt_id, registered_by. R2 adds only the request schema key `img.register_baseline_evidence.request.v2` to the payload hash (MC-IMG-15).

Tested in: IMG-00, IMG-01 (img/reports/test_run.json).

Nothing of this item stays HELD.
