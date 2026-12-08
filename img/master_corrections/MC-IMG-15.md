# MC-IMG-15 — command request schemas lack scope, idempotency, expected versions and the review reference

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/02_COMMAND_DESIGN_CANDIDATE.json (= master/current/02_COMMAND_DESIGN_CANDIDATE.json)`
- File SHA-256: `e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897`
- JSON pointer `/commands/110/request_schema` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `eccc596efad7b8ba254d7f3491741d6347d4035f8d41424edef4212024c55312`
- JSON pointer `/commands/109/request_schema` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `aef9545b3c031b606515d171ed7276229a482f0304cfc25514d2bedad5fa0d50`

## Old (exact excerpt)

`/commands/110/request_schema`

```json
{
 "type": "object",
 "additionalProperties": false,
 "properties": {
  "parity_case_id": {
   "type": "string",
   "format": "uuid"
  },
  "test_receipt_id": {
   "type": "string",
   "format": "uuid"
  },
  "artifact_hash": {
   "type": "string",
   "pattern": "^[0-9a-f]{64}$"
  },
  "result": {
   "type": "string",
   "enum": [
    "PASS",
    "FAIL",
    "OPEN",
    "NOT_RUN"
   ]
  }
 },
 "required": [
  "parity_case_id",
  "test_receipt_id",
  "artifact_hash",
  "result"
 ]
}
```

`/commands/109/request_schema`

```json
{
 "type": "object",
 "additionalProperties": false,
 "properties": {
  "baseline_manifest_id": {
   "type": "string",
   "format": "uuid"
  },
  "mapping_artifact_id": {
   "type": "string",
   "format": "uuid"
  },
  "rollback_ref": {
   "type": "string",
   "format": "uuid"
  },
  "parity_case_ids": {
   "type": "array",
   "items": {
    "type": "string",
    "format": "uuid"
   },
   "uniqueItems": true,
   "maxItems": 1000
  }
 },
 "required": [
  "baseline_manifest_id",
  "mapping_artifact_id",
  "rollback_ref",
  "parity_case_ids"
 ]
}
```

## New

Candidate writer signatures (all: subject, tenant, idempotency key; tenant/actor never from the payload):
- RegisterBaselineEvidence(scope_id, legacy_key, source_ref, source_sha, artifact_id, artifact_hash)
- RecordParityEvidence(parity_case_id, expected_version, test_receipt_id, artifact_hash, result); result OPEN/NOT_RUN is HELD (55000) because
  049 admits no evidence for them
- ProposeBridge(scope_id, request_id, expected_request_version, request_payload_hash, baseline_manifest_id, mapping_artifact_id, rollback_ref,
  candidate_release_id, parity_case_ids[1..1000 unique])
- new: OpenParityCase(scope_id, manifest_id, candidate_release_id, test_key); ProposeProtectedScopeBinding(scope_id, manifest_id,
  owner_approval_artifact_id, owner_approval_digest, restricted_policy_version_id, valid_from, valid_to); CertifyProtectedScopeBinding /
  RevokeProtectedScopeBinding(binding_id, reason); ConfigureImgProtectedSetting(scope_id, key, value, expected_seq, reason);
  ReadProtectedImg(scope_id) (minimized; no source_ref).

## Reason

Each command's own "concurrency" text requires "Expected version mandatory for existing mutable aggregate" (the parity case is mutable
OPEN -> RECORDED) and "revalidate grants"; the independent review must be named to be adopted; the exact protected scope must be named because
root grants never inherit into a protected scope.

## Implemented and tested in

img/sql/02_img_writers.sql; tests IMG-01..IMG-05

## R2 — MC04 ruling 2026-12-08: AMEND

Branch `img/workspace-r2` (base `85d5005`).

- Typed, versioned request schemas: every writer payload hash carries `schema = img.<command>.request.v2`;
- immutable `img.command_schema` registry labels all 11 `api.img_*` functions: 8 WRITER, 1 WRITER_HELD (ProposeBridge), 1 READ, 1 STUB_HELD (activation). Counts reconciled: 10 registry rows (`iam.grantable_action`, handler = function name) = 9 writers + 1 read; the stub has no row;
- the second-review setting path is the versioned `protected_setting.second_reviewer` (MC-IMG-13);
- no direct public helper grants: R1's EXECUTE on `img.bridge_payload` and USAGE on schema img are removed; no `first_owner_default` grants.

Tested in: IMG-13, IMG-12 (img/reports/test_run.json).

Nothing of this item stays HELD.
