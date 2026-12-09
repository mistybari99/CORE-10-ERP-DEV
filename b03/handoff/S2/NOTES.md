# S2 handoff (migration 060, provisional; revised for the MC04 ruling of 2026-12-08 16:08)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/060_b03_party_master_and_attribute.sql`: T/245 `mdm.party`, T/247 `mdm.party_role`, T/236 `mdm.attribute_version`,
  T/246 `mdm.party_contact` (no producer; `consent_ref` CHECK IS NULL, no FK). T/55 `com.consent_record` and the `com` schema are NOT
  created (MC04 C1 FE-081 HELD, no pull-forward; D-45). C/20 RegisterParty (K-5 MANDATORY) and C/168 PublishMasterAttribute (K-5 OPTIONAL)
  — RECORDED no-effect receipts (D-22, D-23, D-25, D-27); C/191 RegisterPartyContact K-1 HELD, no K-5 row (D-46).
- R-06 (D-44): setting OD-R06 `b03.legal_entity.registration`, safe default ABSENT_UNVERIFIED; 050's registration_ref refusal stays; no
  B03 writer touches `org.legal_entity.registration_ref`.
- `tests/b03-s2-postgres.mjs` (P-01..P-12).

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s2-postgres.mjs` PASS on its own database (migrations through 060).
- Full suite: `python3 tests/postgres.py` EXIT 0 on the b03/workspace working copy with migrations 058–064 (060 and 062 as revised for the
  MC04 ruling of 2026-12-08 16:08) and the shared-file patches of S0–S5 applied locally (migration sha256 checked unchanged after the run;
  `b03_prebuild_postgres` = all eight B03 suites `pass`). The same run's receipt passes `tools/b02_gates.validate` (with these patches), and
  `python3 -m unittest tests.test_b02_gates` is OK (132 tests).
- K-3: 060 replaces no function created before it (`function_ownership.changed["060_b03_party_master_and_attribute.sql"] == []`).
- Foreign keys: +14 (pin `fk_unvalidated_over_total` becomes `0/619`; revised for MC04 C1 FE-081: no consent FKs).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "060": "S2")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)
- `b02-configuration-engine-h09.patch` (D-38: the H09 k3_foreign_refs pin excludes the T311 reader api.publish_master_attribute)

## HELD (refused before any write, with re-entry in the refusal text)
- RegisterParty: `attribute_values` (e21r, T/437 not created), `contact_ref` (AP04), `alias` (T/239 crosswalk, Q-1).
- RegisterPartyContact (MC04 C1 FE-081): validated (23514), then 55000 before authority: `CONSENT_REF_HELD` when a consent_ref is given,
  otherwise `CONTACT_CONSENT_HELD` (OD-A4 safe default CONSENT_REQUIRED). `mdm.party_contact` refuses every insert. Re-entry: B05 canonical
  consent and policy, or a lawful policy proving consent not required for a minimized internal contact.
- RecordConsent (C/125): not built; no consent table (B05 target).
- ProvisionLegalEntity (050) with a registration_ref: 55000 R-06 (OD-R06 ABSENT_UNVERIFIED); re-entry a verified jurisdiction rule source.
- PublishMasterAttribute: the changed (second publication) branch `ATTRIBUTE_CHANGE_HELD` (e21r).

## NOT_RUN
- PublishMasterAttribute accepted publication with a real 052 review (needs the 052 request/review route harness; re-entry at integration, D-23).

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.

## MC04 ruling 2026-12-08 19:53 (revision on b03/workspace)
- 060 text only: PARTY_CONTACT_REF_HELD names the consent pair as design only and FE-081 + B05; aliases re-enter with the S5 crosswalk.
- Base: canonical `85d5005` merged one way (`4d12200`); the shared-file patches were regenerated and, applied in slice order on `4d12200`, reproduce the local shared files exactly. State stays READY_FOR_INTEGRATION.
- Evidence: every slice suite PASS on its own database, then the full suite `python3 tests/postgres.py` EXIT 0 (nine B03 suites pass incl. the E1C candidate; FK total 0/679; function_ownership.changed empty for 058–064; b02_gates.validate OK; unittest OK 132).

## Canonical sync 2026-12-09 (`8622825`, PR #39, C017) and renumbering (D-54, D-55)
- Canonical `8622825` merged one way as `e1f443a`; it adds `057_single_site_writer.sql`. This slice's migration moved from 059 to 060
  (file name, suite, registry, K-3 map and handoff patches); no SQL logic changed. Numbers stay provisional; the Lead assigns the final ones.
- C017: this slice creates no site and no scope; it only reads them. S0-08 proves no B03 function inserts `org.site` or `iam.scope_registry`.
- Evidence: slice suite PASS on its own database (chain 001–064), then the full suite EXIT 0 on `e1f443a` (nine B03 suites pass,
  site_writer pass, FK 0/679, function_ownership.changed empty for 058–064, b02_gates.validate OK, unittest OK 132). The handoff patches,
  applied in slice order on `e1f443a`, reproduce the local shared files exactly. State unchanged.
