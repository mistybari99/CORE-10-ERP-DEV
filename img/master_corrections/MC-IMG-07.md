# MC-IMG-07 — img.bridge_proposal: approval_ref optional although the proposal needs independent review

Kind: gap · Status: PROPOSED (the Master is not edited; MC04 adopts at integration)

## Source

- File: `img/sources/execution_pack/01_TABLE_DESIGN_CANDIDATE.json (= master/current/01_TABLE_DESIGN_CANDIDATE.json in the R02 handover)`
- File SHA-256: `cae3bc348528236a83b7a6cad4d3fbacf11c4e95c7bad7c39cdeccb5970e49df`
- JSON pointer `/tables/159/definition/columns/8` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `2b87fa51e793edc3693d5b5f12e10ed872b0a13ab4ecd636d24f4881e2d9d2eb`
- JSON pointer `/tables/159/definition/columns/9` — excerpt SHA-256 (canonical JSON: sorted keys, no spaces, UTF-8) `d20b3b87104498eef10815909fe0273e9a026b53fdfaaf7809cc10bca8d6c615`

## Old (exact excerpt)

`/tables/159/definition/columns/8`

```json
{
 "name": "approval_ref",
 "type": "id",
 "required": false,
 "sql_type": "uuid",
 "validation": {
  "type": "string",
  "format": "uuid"
 },
 "semantic_reference_contract": "DIRECT_SCOPED_REFERENCE_CANDIDATE pol.review_decision"
}
```

`/tables/159/definition/columns/9`

```json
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
```

## New

`approval_ref uuid NOT NULL` -> pol.review_decision (tenant_id, id): the final APPROVE decision of the reviewed RequestAction 'ProposeBridge'.
ADD `scope_id`, `candidate_release_id`, `request_id` (-> pol.action_request, UNIQUE: one proposal per approval), `command_receipt_id` (the
COMMITTED adoption receipt), `proposal_digest` (= api._payload_hash of the approved requested_payload), `proposed_by`.
`state` CHECK (state = 'PROPOSED'), `version` = 1. The writer adopts the request through api._adopt_request (quorum and reviewer independence
from the Owner's POL route; requester never reviews; adopter = requester; effect = exactly the approved payload).

## Reason

"Authority: IMG restricted mapping review HOLD" and OD-08 / R130 require a separate review before a bridge proposal exists. An
optional approval_ref lets a proposal exist without review. No later state has a producer (IMG GO is HELD).

## Implemented and tested in

img/sql/01_img_tables.sql section 4; api.img_propose_bridge; test IMG-04
