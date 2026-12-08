# S2 handoff (migration 059, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/059_b03_party_master_and_attribute.sql`: T/245 `mdm.party`, T/247 `mdm.party_role`, T/236 `mdm.attribute_version`,
  T/246 `mdm.party_contact`, T/55 `com.consent_record` (held). C/20 RegisterParty, C/191 RegisterPartyContact (K-5 MANDATORY), C/168
  PublishMasterAttribute (K-5 OPTIONAL) — RECORDED no-effect receipts (D-22..D-25, D-27).
- `tests/b03-s2-postgres.mjs` (P-01..P-11).

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s2-postgres.mjs` PASS on its own database (migrations through 059).
- Full suite: `python3 tests/postgres.py` EXIT 0 on the b03/workspace working copy with migrations 057–061 and the shared-file patches of
  S0–S3b applied locally (receipt sha256 of the migrations equal to the committed files; `b03_prebuild_postgres` = every B03 suite `pass`).
  The same run's receipt passes `tools/b02_gates.validate` (with these patches), and `python3 -m unittest tests.test_b02_gates` is OK (132 tests).
- K-3: 059 replaces no function created before it (`function_ownership.changed["059_b03_party_master_and_attribute.sql"] == []`).
- Foreign keys: +19 (pin `fk_unvalidated_over_total` becomes `0/624`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "059": "S2")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)
- `b02-configuration-engine-h09.patch` (D-38: the H09 k3_foreign_refs pin excludes the T311 reader api.publish_master_attribute)

## HELD (refused before any write, with re-entry in the refusal text)
- RegisterParty: `attribute_values` (e21r, T/437 not created), `contact_ref` (AP04), `alias` (T/239 crosswalk, Q-1).
- RegisterPartyContact: `consent_ref` 55000 `CONSENT_REF_HELD` (Q-1); OD-A4 safe default CONSENT_REQUIRED (a contact without consent reports NOT_ASSERTED, never opt-in).
- RecordConsent (C/125): not built; `com.consent_record` refuses every insert (`CONSENT_EVIDENCE_PAIR_NOT_ADMITTED`).
- PublishMasterAttribute: the changed (second publication) branch `ATTRIBUTE_CHANGE_HELD` (e21r).

## NOT_RUN
- PublishMasterAttribute accepted publication with a real 052 review (needs the 052 request/review route harness; re-entry at integration, D-23).

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.
