# E1C handoff: E-1 candidate (MC04 ruling 2026-12-08 19:53, Q-1 ACCEPT-MODIFIED)

State: CANDIDATE, NOT READY_FOR_INTEGRATION. A design ruling only: nothing here is admitted and no migration number is taken. It may enter
only through the B03 admission packet together with the separate held-contract admission RD-082 (Q-1(c)), which lists exactly the two
candidate pairs, and the K-3 handover of the 011 objects (`b03/design/e_reentry.json`).

## Delivered on b03/workspace
- `b03/candidate/e1_evidence_pairs.sql` (not in `migrations/`): OPENING_IMPORT intent kind with three typed columns and the server digest
  `b03.opening_import.v1`; pair CHECK with exactly five pairs (the three B02 originals + OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT +
  PARTY_CONSENT_EVIDENCE / PARTY); conditional intent reference (NULL only for PARTY); T422 `opening_import_intent_id` and `party_id`, exactly
  one of four; forward-only `ops.evidence_result_hash`; the 011 binder unchanged, plus `ops.bind_evidence_source_e1c` for the two new
  revisions; private writers `api._e1c_open_opening_import_intent` and `api._e1c_register_evidence_artifact`; the test-only seam
  `ops.e1c_simulated_admission` (never part of an admission).
- `tests/b03-e1c-postgres.mjs` (C-01..C-07), registry key `E1C` (no migration), run by the existing B03 block of `tests/postgres.py`.

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Red first: with an empty candidate file every test C-01..C-07 fails.
- Green: `node tests/b03-e1c-postgres.mjs` PASS on its own database (chain 001–064, then the candidate under the live marker).
- The full suite result is in `b03/reports/STATUS.md`.

## Shared-file patches
None. The candidate changes no shared file; when admitted, the Lead turns it into a numbered migration with its own K-3 and FK-pin patches.

## HELD (refused before any write)
- Anywhere without the live synthetic marker: 55000 `E1_CANDIDATE_NOT_ADMITTED` (the whole file).
- OPENING_IMPORT intent / opening pair without admission: `OPENING_IMPORT_INTENT_NOT_ADMITTED` / `OPENING_EVIDENCE_PAIR_NOT_ADMITTED` (RD-082).
- RegisterEvidenceArtifact: K-1 HELD (immutable) → 42501 even with the seam.
- Consent pair writer: `CONSENT_EVIDENCE_PAIR_HELD` (FE-081 + B05 COM consent parent and admitted route).
- The three B02 pairs: `B02_EVIDENCE_PAIR_NOT_REOPENED` (they keep their B02 producer).
- Master retirement (S3b), occurrence/dedup (S4), legacy manifest T478 0.26r (S5 or later): `EVIDENCE_PAIR_NOT_ADMITTED` with the re-entries.
- StageOpening successor, ApproveOpening (B04): unchanged, HELD.

## Canonical sync 2026-12-09 (`8622825`, C017) and renumbering (D-54)
- The chain is now 001–064 (057 canonical C017, B03 058–064). The candidate changed only in its migration-number text; it creates no site
  or scope. `b03-e1c` PASS alone and in the full suite on `e1f443a`. Still CANDIDATE, not for integration until admitted.
