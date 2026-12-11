# Handoff B03-A — parties and roles, items, units and conversions, barcodes (UI thread → Lead)

Branch `ui/workspace` (base a5ca4b87, exact-head CI success). LOCAL CANDIDATE, not reviewed, not integrated. Builds on B02-A..B02-C.

## What the Lead does at integration
1. **Number the read migration.** `ui/migrations/UI-04_master_data_reads.sql` → next free number after UI-03's.
   - `api.ui_parties` — the workspace's parties (060) with role keys in force now, starting later and ended, and the nearest role end.
     Gate: `RegisterParty` at exactly this TENANT scope.
   - `api.ui_item_master` — items (with base unit), units (only under the live synthetic marker, 061 RLS), conversions (exact factors
     as decimal text, "in effect now" = the latest start at or before now for the same from / to / item-or-all) and barcodes.
     Gate: any of `RegisterItem`, `PublishConversion`, `RegisterBarcode` at this scope. One read serves three screens.
   - Same rules as UI-01..UI-03: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED,
     audit tenant context set and restored.
2. **Apply `tests-postgres.py.patch` instead of the B02-C one** (cumulative: B02-A..B03-A suites, receipt key `ui_slices`).
3. Writers used as they are (no new writer): `api.register_party`, `api.register_item`, `api.publish_conversion`, `api.register_barcode`.
   The adapter adds only the writers' sole admitted options: party kind `ORGANIZATION` with one role at the workspace root; barcode at
   the workspace root on the plain (unselected-scheme) branch.

## Route decisions to confirm
- HELD in the route (never reach the database), each with its writer's own hold key: person party `PARTY_KIND_HELD`, other name
  `PARTY_ALIAS_HELD`, contact `CONTACT_CONSENT_HELD`, extra field `ATTRIBUTE_PUBLICATION_HELD`, variant `VARIANT_BRANCH_HELD`, item alias
  `ITEM_ALIAS_HELD`, retirement `RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED`, barcode scheme / pack / variant `BARCODE_SCHEME_BRANCH_HELD` /
  `BARCODE_PACK_BRANCH_HELD` / `BARCODE_VARIANT_BRANCH_HELD`.
- `publish_unit` → `UNIT_REGISTRY_NOT_ADMITTED` is the **console's own name**: 061 has no workspace unit writer (private genesis under the
  synthetic marker only; governance B03 matrix "FIXTURE ONLY"). The screen says the demo has test units only.
- The B03-B ops (capture, duplicates, openings) are already in the route; their reads come in UI-05 (next handoff).
- The route's `values` rule now also takes `DATETIME` (063 admits it); a new rule `hash` (64 lowercase hex) is for the capture form hash.

## Tests
`npm test` 120/120 (UI-R09, UI-C10 added); `ui/tests/ui-b03a-postgres.mjs` UD-01..04; `ui/tests/ui_b03a_browser.py` UD-05..09 (Chromium,
phone widths, BN / Eng-Bng / EN). Units in the suites and the demo are FIXTURE setup through `api._publish_synthetic_unit`, as
`tests/b03-exit-postgres.mjs` does; everything else goes through the console route.
