# B03 pre-build: open MC04 questions (one batched, final prompt)

Status: ANSWERED. Q-1 and Q-2 ANSWERED by the MC04 ruling of 2026-12-08 19:53 (both ACCEPT-MODIFIED, design ruling only; D-48..D-53); Q-3 ANSWERED by the ruling of 16:08 (C029, D-47). No question is open; nothing is to be sent.
Everything else is built (README §2). The ruling also decided R-06, A5 and C1 (D-44..D-47); no new question arises from it.
No business, consent, retention, finance or product value is asked. No Owner vote is asked.

The prompt between the lines is ready to copy to MC04 as one message.

---

**CORE10 B03 pre-build thread → MC04: three bounded technical questions (2026-12-08)**

Context: branch `b03/workspace` (isolated pre-build; B03 not admitted). Base: canonical `9082e35` (PR #33; exact-head CI 48016557469 success on the same tree). Sources: 07:43 handoff, 10:14 rulings, the Lead's B03 design-only bundle, 06:45 Part 1/2, 07:24 consolidated report, R02 table/command design (`cae3bc34…`, `e2870d32…`). Full check: `b03/reports/READINESS_CHECK.md`.

**Q-1 (E-1): evidence pairs for B03 subjects. — ANSWERED 2026-12-08 19:53: ACCEPT-MODIFIED. Two candidate pairs in design (OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT with the new OPENING_IMPORT intent kind; PARTY_CONSENT_EVIDENCE / PARTY, its consent branch HELD for FE-081 + B05); master retirement (S3b), occurrence/dedup evidence (S4) and the legacy manifest (S5 or later) HELD; a separate held-contract admission RD-082 is required. Candidate: `b03/candidate/e1_evidence_pairs.sql` (D-48..D-52).** `migrations/011_evidence_facts.sql` admits exactly three (kind, subject_kind) pairs and a two-column typed-subject XOR. No B03 subject has a pair. The 07:24 report proposes, without admitting:
- opening: `OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT` + T422 `opening_import_intent_id` (L77), but RD-024 and 06:45 P1 L83 say `OPENING_SOURCE_DOCUMENT / REGISTERED_OPENING_SCOPE`;
- consent: `PARTY_CONSENT_EVIDENCE / PARTY` with a T422 party FK (L63).
No pair is named for master retirement (T243 `evidence_id NOT NULL`), occurrence/dedup physical evidence (C/81, C/83 `evidence_ids`) or the legacy manifest (T478, 0.26r).
Please rule: (a) which pairs are admitted under the held `RegisterEvidenceArtifact 0.24r-evidence-pair-design` (one exact pair per subject, or HOLD); (b) for opening, which subject (`OPENING_IMPORT_INTENT` or `REGISTERED_OPENING_SCOPE`) and whether a new `OpenEvidenceIntent` kind `OPENING_IMPORT` is part of it; (c) whether naming the extension in the B03 admission decision is the authority (bundle E-1), or a separate held admission is needed (RD-082).
Until ruled, held: StageOpening (C/21), RetireMasterIdentity (C/170), RecordConsent (C/125) and the `consent_ref` branch of RegisterPartyContact (C/191), non-empty `evidence_ids` on CaptureOccurrence (C/81) and ResolveDuplicate (C/83), PrepareLegacyIdentitySourceManifest. All refuse 55000 before any write; C/81 and C/83 commit with `evidence_ids = []` only.

**Q-2 (E-2, extended): the C/278 RegisterRuleDefinition family producer. — ANSWERED 2026-12-08 19:53: ACCEPT-MODIFIED. Five families in design (formula_ref, TRADE_SCAN_SCHEME, TRADE_MEASUREMENT_METHOD, UNIT_AND_ALIASES, UNIT_ROLE_AND_PACKAGE), each only after its certified schema, handler, consumer, proof and admission; a foundation-style re-entry item and the K-3 handover are required; the synthetic unit publisher stays a fixture. All five stay HELD here (D-53, `b03/design/e_reentry.json`).** `migrations/053_capability_and_method_definitions.sql:547` admits only `APPROVAL` and `method_version_ref`. `pol.valid_definition_family` and the C/301 allowlist already list `formula_ref`, `TRADE_SCAN_SCHEME`, `TRADE_MEASUREMENT_METHOD`. 07:24 RD-029 expected the selected family union to be materialized "Before B02 G (055) / F"; it was not. 07:24 RD-030 adds that the two CP0021 UNIT branches (`UNIT_AND_ALIASES`, `UNIT_ROLE_AND_PACKAGE`) have no typed definition, so private unit genesis (UNIT_PUBLISH) has no producer either.
Please rule: (a) the exact family list C/278 admits for B03 (only the families a gated branch uses: `formula_ref` for AP06 metrics, the two TRADE families for the selected scan/measurement branches of C/81, C/84, C/169, and the two UNIT families), each through /301 → /299 → POL review → /278 as in 053; (b) whether this is covered by AP-06/AP-07 (C10-DEC-0015 "exact delta") or needs a foundation-style item like FND-B02-20 plus a K-3 handover of the POL function (053 owns it); (c) whether a private unit publisher limited to a live synthetic isolation marker (the 053 precedent) is acceptable as the pre-admission build of S3a.
Until ruled, held: every `rpt.metric_definition` / `rpt.report_definition` row (S1R tables exist with zero definitions; RefreshProjection and ReadScopedProjection return UNKNOWN, never zero); PublishMetricDefinition (C/192) and PublishReport (C/75); the selected scan/measurement branches (DENY_NO_BUILD; parent 0.4 paths operate); operational unit genesis (55000 `UNIT_GENESIS_FAMILY_NOT_ADMITTED`; synthetic-marker build only).

**Q-3: C029 and the base item writer. — ANSWERED 2026-12-08 16:08 (MC04 C029): the base writer proceeds; no tracking-dependent item write until TR-01..TR-08. Kept for the record; remove from the prompt.** The B02 exit record keeps C029 HELD with re-entry "Before B03 item writer and B04 lot/B05 production" (TR-01..TR-08 before B04). The 10:14 ruling holds only the ITEM / ITEM_CLASS tracking selectors until a qualified B03 parent exists.
Please rule: may the S3b RegisterItem base writer (item identity, base unit, no tracking choice; tracking resolves UNKNOWN / BLOCKED `TRACKING_MANDATORY_SOURCE_ABSENT`) be built and gate-tested before C029 closes, with C029 closure a condition of B03 admission of that writer only? Until ruled: RegisterItem is built that way and marked HELD_FOR_ADMISSION on C029; no tracking value is inferred.

Answer format requested: per question ACCEPT / ACCEPT-MODIFIED / REJECT / HELD, with the exact delta or re-entry. No implementation, migration number or admission is asked.

---

## Not asked (settled by source; recorded so they are not raised again)

- T238 factor sign (> 0) — 07:43 P3, C/19 guard, 06:45 P1 L75.
- ApproveOpening posting — B04-held (07:43 P4).
- AP05 retention — M011 NULL-only kept, RETAIN, no T359 (07:43 P3).
- Slice order and T243 in S3b — 07:43 §3, 07:24 L207.
- Business values OD-A1..A9 — settings with safe defaults (`b03/design/registry.json`), never asked (Owner rule, README §2).

## Prompt

Nothing to send: Q-1, Q-2 and Q-3 are answered (16:08 and 19:53). The question text above is kept as the record.
