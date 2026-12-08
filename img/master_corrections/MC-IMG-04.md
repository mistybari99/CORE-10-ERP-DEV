# MC-IMG-04 — img.protected_scope_binding: "Immutable append; correction linked" but no link, actor or receipt, and a unique key that blocks the append

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/463/definition/fields` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `9abf47ac66a792d6325c547c16d7824bffe66c874a57b29e26a18335fcfbeb91`
- JSON pointer `/tables/463/definition/candidate_unique_keys` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `e4a7a6aee03f8bc896ca68b493e9b57b4e90d20868be1285da9a72519d461979`
- JSON pointer `/tables/463/definition/mutation` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `79695c18164d442de866b8a67cd58930a000cbdd95cbdad618153abd52780aa6`

## Old (exact excerpt)

`/tables/463/definition/fields`

```json
{
 "id": "uuid required",
 "tenant_id": "uuid required",
 "scope_id": "uuid required",
 "business_id": "uuid required",
 "baseline_manifest_id": "uuid required",
 "owner_approval_digest": "char(64) required",
 "restricted_policy_version_id": "uuid required",
 "valid_from": "timestamptz required",
 "valid_to": "timestamptz optional",
 "binding_state": "enum(PROPOSED,CERTIFIED,REVOKED) required"
}
```

`/tables/463/definition/candidate_unique_keys`

```json
[
 [
  "tenant_id",
  "id"
 ],
 [
  "tenant_id",
  "scope_id",
  "valid_from"
 ]
]
```

`/tables/463/definition/mutation`

```json
"Immutable append; correction linked, not overwrite."
```

## New

Keep all ten Master fields. ADD `previous_binding_id` (self FK, UNIQUE (tenant_id, previous_binding_id): the chain cannot fork,
CHECK PROPOSED <=> previous_binding_id IS NULL), `owner_approval_artifact_id` (FK (tenant, id, content_hash) -> ops.evidence_artifact so that
owner_approval_digest names stored bytes), `actor_id`, `command_receipt_id`, `created_at`. The FK to the manifest becomes
(tenant_id, baseline_manifest_id, scope_id) -> manifest (tenant_id, id, scope_id) ("same original manifest" of the same scope).
REPLACE the unique key (tenant_id, scope_id, valid_from) by: at most one live chain (head PROPOSED or CERTIFIED) per (tenant, scope), enforced by
the writer under a per-scope lock. Transitions PROPOSED -> CERTIFIED -> REVOKED are new rows (candidate writers ProposeProtectedScopeBinding,
CertifyProtectedScopeBinding, RevokeProtectedScopeBinding; MC-IMG-15). The certifier is never the proposer (mandatory).

## Reason

An append-only state machine needs a link from each row to the row it supersedes, and (tenant, scope, valid_from) would reject the
successor row, which keeps the same validity window. The Master gives no producer for any binding row (inventory F) and no separation between
proposing and certifying the "separate owner approval".

## Implemented and tested in

img/sql/01_img_tables.sql section 2; api.img_propose_scope_binding / img_certify_scope_binding / img_revoke_scope_binding; tests IMG-02, IMG-07

## R2 — MC04 ruling 2026-12-08: ADOPT

Branch `img/workspace-r2` (base `85d5005`).

No change beyond R1 (append-only binding chain, certifier ≠ proposer). Schema keys added to the payload hashes.

Tested in: IMG-02, IMG-07 (img/reports/test_run.json).

Nothing of this item stays HELD.
