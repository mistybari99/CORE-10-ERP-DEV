# MC-IMG-05 — img.parity_case: no producer of the OPEN case, no release/environment, open result and state keys

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/160/definition/columns` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `546ccda141998392ad55f13c41dc6ee0eecd1e723b3da8c44d723d91a81e6efb`
- JSON pointer `/tables/160/definition/foreign_keys` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `b99ba0910f0876bab1b3d46fc30e7ff1e31b5f5ca0dd8898dca6fb852976407d`

## Old (exact excerpt)

`/tables/160/definition/columns`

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
  "name": "manifest_id",
  "type": "id",
  "required": true,
  "sql_type": "uuid",
  "validation": {
   "type": "string",
   "format": "uuid"
  }
 },
 {
  "name": "test_key",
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
  "name": "artifact_hash",
  "type": "hash",
  "required": false,
  "sql_type": "char(64)",
  "validation": {
   "type": "string",
   "pattern": "^[0-9a-f]{64}$"
  }
 },
 {
  "name": "result",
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

`/tables/160/definition/foreign_keys`

```json
[
 {
  "column": "manifest_id",
  "target": "img.protected_baseline_manifest",
  "target_key": "tenant_id,id",
  "constraint": "FK; restrict delete; same-tenant for scoped targets; separate entity checks as applicable",
  "columns": [
   "tenant_id",
   "manifest_id"
  ],
  "target_columns": [
   "tenant_id",
   "id"
  ],
  "delete_rule": "RESTRICT",
  "deferrable": "INITIALLY IMMEDIATE; defer only certified atomic provisioning cycle"
 },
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

Keep all ten Master columns. `result` CHECK IN ('PASS','FAIL','OPEN','NOT_RUN') (the command's enum), `state` CHECK IN ('OPEN','RECORDED').
ADD `scope_id`, `candidate_release_id` + `environment` (FK (tenant, id, environment) -> aud.release_identity), `open_receipt_id`,
`test_receipt_id`, `evidence_receipt_id` (-> aud.evidence_receipt), `record_receipt_id`, `recorded_by`, `recorded_at`.
OPEN rows: version 1, result NOT_RUN, nothing recorded. RECORDED rows: version 2, every evidence column set. The only UPDATE is
OPEN -> RECORDED (trigger-guarded, identity columns frozen). New candidate command OpenParityCase produces the OPEN case.

## Reason

RecordParityEvidence has pre_state OPEN ("Resolve preexisting parity case") but no command creates a case. Its guard requires
"Exact version/env ... test environment, test receipt, measured result and artifact bytes", none of which has a column. The 049 evidence
registry admits PASS/FAIL only for an aud.release_identity in its own environment, so the case must name that release.

## Implemented and tested in

img/sql/01_img_tables.sql section 3; api.img_open_parity_case / api.img_record_parity_evidence; test IMG-03

## R2 — MC04 ruling 2026-12-08: ADOPT

Branch `img/workspace-r2` (base `85d5005`).

No change beyond R1. `parity.recorder_separation` is now a versioned B3 setting; SELF_ALLOWED never overrides a mandatory 049 separation rule for `IMG_PARITY_RECORDING`.

Tested in: IMG-03 (img/reports/test_run.json).

Nothing of this item stays HELD.
