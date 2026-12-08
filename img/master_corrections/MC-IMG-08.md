# MC-IMG-08 — img.bridge_proposal ref kinds name targets that do not exist or have no FK

Kind: contradiction · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/159/definition/columns/7` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `51dfdb3ffc8e616d35d02c275d2a7e54c8306598c9cbd66955fad48e0a75d004`
- JSON pointer `/tables/159/definition/columns/10` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `2849761b997ad61c02994b8006079d652eb9953273caa9dba543dada93c2d2d5`
- JSON pointer `/tables/159/definition/columns/11` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `f62dcc016865b15727abc14d402547923e8baf017d70621dc32c06b38afbb266`

## Old (exact excerpt)

`/tables/159/definition/columns/7`

```json
{
 "name": "rollback_ref",
 "type": "id",
 "required": true,
 "sql_type": "uuid",
 "validation": {
  "type": "string",
  "format": "uuid"
 },
 "semantic_reference_contract": "REGISTERED_KIND_RESOLVER ops.evidence_artifact;rec.backup_manifest"
}
```

`/tables/159/definition/columns/10`

```json
{
 "name": "rollback_ref_kind",
 "sql_type": "text",
 "required": true,
 "validation": {
  "type": "string",
  "enum": [
   "rec.backup_manifest",
   "rec.restore_plan",
   "ops.evidence_artifact"
  ]
 }
}
```

`/tables/159/definition/columns/11`

```json
{
 "name": "approval_ref_kind",
 "sql_type": "text",
 "required": false,
 "validation": {
  "type": "string",
  "enum": [
   "pol.review_decision",
   "aud.evidence_receipt"
  ]
 }
}
```

## New

`rollback_ref_kind` CHECK = 'ops.evidence_artifact' (FK rollback_ref -> ops.evidence_artifact). `rec.backup_manifest` and `rec.restore_plan`
are HELD until those B09 tables exist (re-entry: B09 backup/restore slice). `approval_ref_kind` CHECK = 'pol.review_decision'.
`aud.evidence_receipt` is removed from the approval kinds: an evidence receipt is not an approval and the column's reference contract names
only pol.review_decision. CHECK mapping_artifact_id <> rollback_ref.

## Reason

A polymorphic reference without an FK cannot be proven same-tenant. rec.* tables are not in this branch. The approval kind enum
contradicts the column's own semantic_reference_contract.

## Implemented and tested in

img/sql/01_img_tables.sql section 4; test IMG-04

## R2 — MC04 ruling 2026-12-08: AMEND

Branch `img/workspace-r2` (base `85d5005`).

- `approval_ref` → `pol.review_decision` only (FK), unchanged kind;
- rollback reference is candidate evidence only: `bridge_proposal.rollback_evidence_status` CHECK = `CANDIDATE_ONLY`; no PASS claim anywhere; the protected read reports `rollback_evidence = CANDIDATE_ONLY`;
- REC backup/restore stays HELD (`rec_backup_restore = HELD` in the read).

Tested in: IMG-04, IMG-05 (img/reports/test_run.json).

Stays HELD: REC backup/restore and the protected artifact namespace (R-IMG-4). Re-entry: the B09 backup/restore slice (`rec.*`).
