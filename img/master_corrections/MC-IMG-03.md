# MC-IMG-03 — RegisterBaselineEvidence request field `legacy_id` vs column `legacy_key`; open state keys; no re-baseline rule

Kind: contradiction · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/02_COMMAND_DESIGN_CANDIDATE.json (= master/current/02_COMMAND_DESIGN_CANDIDATE.json)`
- File SHA-256: `e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897`
- JSON pointer `/commands/108/request_schema` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `e468b0e5f6b891db9f6baa63066c4cf9c5246dd03a359d6b91ef1700566f735a`
- JSON pointer `/commands/108/result_state` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `0d9fbf37f58cefe54fc014ce8bbc81666584f99d2e54784b7f30e3fc4a6d7164`

## Old (exact excerpt)

`/commands/108/request_schema`

```json
{
 "type": "object",
 "additionalProperties": false,
 "properties": {
  "source_ref": {
   "type": "string",
   "minLength": 1,
   "maxLength": 4000
  },
  "source_sha": {
   "type": "string",
   "pattern": "^[0-9a-f]{64}$"
  },
  "artifact_hash": {
   "type": "string",
   "pattern": "^[0-9a-f]{64}$"
  },
  "legacy_id": {
   "type": "string",
   "minLength": 1,
   "maxLength": 160,
   "pattern": "^[A-Za-z0-9_.:/-]+$"
  }
 },
 "required": [
  "source_ref",
  "source_sha",
  "artifact_hash",
  "legacy_id"
 ]
}
```

`/commands/108/result_state`

```json
"BASELINED"
```

## New

- Request field `legacy_id` maps to column `img.protected_baseline_manifest.legacy_key` (the column name is kept; the request field is
  renamed `legacy_key` in the candidate writer `api.img_register_baseline_evidence(p_legacy_key)`).
- ADD request fields `scope_id` and `artifact_id` (MC-IMG-01) and an idempotency key.
- `state` is CHECK (state = 'BASELINED') (the command's result_state; no other producer exists).
- A second baseline for the same (tenant, legacy_key) is a business choice: Owner setting `baseline.rebaseline` (BLOCKED | ALLOWED),
  safest default BLOCKED (MC-IMG-13).

## Reason

The request names `legacy_id`, the table names `legacy_key`: one field, two names. The state column is a free key pattern although the
only producer yields BASELINED. Whether an existing legacy identity may be re-baselined is not stated anywhere; under the Owner rule it is a
setting with both directions and the safe default.

## Implemented and tested in

api.img_register_baseline_evidence; test IMG-01

## R2 — MC04 ruling 2026-12-08: ADOPT

Branch `img/workspace-r2` (base `85d5005`).

No change beyond R1 (`legacy_key`; BASELINED; rebaseline governed by `baseline.rebaseline`, now a versioned B3 setting).

Tested in: IMG-01 (img/reports/test_run.json).

Nothing of this item stays HELD.
