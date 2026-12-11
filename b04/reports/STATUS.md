# B04 pre-build status

PASS below means the named suite was run here, on a throwaway local PostgreSQL 17 (the pinned image) with synthetic data, and exited
0. Nothing here is admitted, merged or CI-verified. "READY" means READY_FOR_INTEGRATION as storage plus HELD commands: no B04 command
writes anything yet: B04 is not admitted (MC04 combined ruling 2026-12-11, CONDITIONAL GO), and each command also names its own
blocker and re-entry (see each handoff's NOT_RUN and HELD lists).

| Slice | Migration | Suite | Built | Tests | HELD | Next |
|---|---|---|---|---|---|---|
| Step 0 | — | — | README, READINESS_CHECK, SLICE_PLAN, MC04_QUESTIONS, DECISIONS | — | Q-1..Q-4 ruled 2026-12-11 (D-25) | S1 |
| S1 FIN ledger core | 067 (provisional) | tests/b04-s1-postgres.mjs | 6 tables (Q-2 journal shape, Q-3 dimension_ref closed), 2 synthetic publishers, 2 native writers (DefineFiscalPeriod, PublishChartOfAccounts; DEMO, D-36), CHART_OF_ACCOUNTS definition chain, 3 HELD stubs | F-01..F-08, F-10..F-14 PASS, F-09 NOT_RUN (re-entry named) | PostJournal, ReverseJournal (posting route: next, S1-W2), PublishFXRate (no FX evidence pair yet) | READY; handoff/S1 |
| S2 FIN period close / reopen | 068 (provisional) | tests/b04-s2-postgres.mjs | 2 tables, 2 HELD stubs | P-01..P-05 PASS, P-06 NOT_RUN (re-entry named) | ClosePeriod (reconciliation evidence), ReopenPeriod | READY; handoff/S2 |
| S3 FIN open items | 069 (provisional) | tests/b04-s3-postgres.mjs | 2 tables, 3 HELD stubs | O-01..O-05 PASS, O-06 NOT_RUN (re-entry named) | RecognizeReceivable, AllocateOpenItem, ReverseTenderAllocation | READY; handoff/S3 |
| S4 INV stock core | 070 (provisional) | tests/b04-s4-postgres.mjs | 7 tables, 4 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ReserveStock (STOCK_SOURCE_NOT_ADMITTED), ReleaseReservation (STOCK_SOURCE_NOT_ADMITTED), ReverseStockMovement (STOCK_SOURCE_NOT_ADMITTED), RecordDisposition (LOT_BRANCH_HELD) | READY; handoff/S4 |
| S5 INV transfer / count | 071 (provisional) | tests/b04-s5-postgres.mjs | 7 tables, 6 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ApproveCountAdjustment (STOCK_SOURCE_NOT_ADMITTED), ConfirmReceipt (STOCK_SOURCE_NOT_ADMITTED), DispatchStock (STOCK_SOURCE_NOT_ADMITTED), IssueStock (STOCK_SOURCE_NOT_ADMITTED), MoveStockWithinSite (STOCK_SOURCE_NOT_ADMITTED), RecordCount (EVIDENCE_PRODUCER_HELD) | READY; handoff/S5 |
| S6 INV serial / quality / recall | 072 (provisional) | tests/b04-s6-postgres.mjs | 27 tables, 9 HELD stubs, 3 held contracts with no route | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ApproveFEFOException (FORWARD_LINK_HELD), OpenRecall (LOT_BRANCH_HELD), PackStock (LOT_BRANCH_HELD), PlaceQualityHold (LOT_BRANCH_HELD), RecordInspection (LOT_BRANCH_HELD), ReleaseQuality (LOT_BRANCH_HELD), PrepareRecallTraceSnapshot (LOT_BRANCH_HELD), TraceLotGenealogy (LOT_BRANCH_HELD), ValidateMaterialCompatibility (LOT_BRANCH_HELD); no route (A5): RecordRecallDisposition, CloseRecall, ExtendRecallScope | READY; handoff/S6 |
| S7 PUR procure-to-pay | 073 (provisional) | tests/b04-s7-postgres.mjs | 29 tables, 14 HELD stubs, 1 held contracts with no route | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | ApproveSupplierQualification (EVIDENCE_PRODUCER_HELD), AuthorizePurchase (MASTER_CONTRACT_GAP, D-34), CertifyGrowerDelivery (FORWARD_LINK_HELD), ClosePurchaseOrder (POSTING_NOT_ADMITTED), MatchSupplierInvoice (POSTING_NOT_ADMITTED), PublishRFQ (PURCHASE_REQUEST_SOURCE_HELD, D-34), RecordReceiptEvidence (EVIDENCE_PRODUCER_HELD), RecordSupplierQuote (EVIDENCE_PRODUCER_HELD), RecordTradeDocument (FORWARD_LINK_HELD), RegisterTradeShipment (FORWARD_LINK_HELD), ResolveAdvance (FORWARD_LINK_HELD), ReturnSupplierGoods (STOCK_SOURCE_NOT_ADMITTED), RecordPurchaseRequest (DEMAND_SOURCE_HELD, D-34), RegisterNonInvoiceSupplierCreditBasis (EVIDENCE_PRODUCER_HELD); no route (A5): RecognizeSupplierCreditNote | READY; handoff/S7 |
| S8 PAY tenders | 074 (provisional) | tests/b04-s8-postgres.mjs | 6 tables, 6 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | RecordCashHandover (CASH_CUSTODY_NOT_ADMITTED), RecordCashTender (POSTING_NOT_ADMITTED), RecordManualBankTender (POSTING_NOT_ADMITTED), RecordVerifiedCapture (PROVIDER_BRANCH_HELD), ResolveDiversion (CASH_CUSTODY_NOT_ADMITTED), ManageCashShift (CASH_CUSTODY_NOT_ADMITTED) | READY; handoff/S8 |
| S9 PAY bank / settlement / refund | 075 (provisional) | tests/b04-s9-postgres.mjs | 13 tables, 8 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | AuthorizeRefund (FORWARD_LINK_HELD), ImportBankStatement (EVIDENCE_PRODUCER_HELD), MatchSettlement (TENDER_NOT_ADMITTED), RecordPayrollPayment (FORWARD_LINK_HELD), RecordVerifiedRefund (FORWARD_LINK_HELD), ReversePayrollPayment (FORWARD_LINK_HELD), SplitTender (FORWARD_LINK_HELD), MatchBankStatement (TENDER_NOT_ADMITTED) | READY; handoff/S9 |
| S10 FIN costing | 076 (provisional) | tests/b04-s10-postgres.mjs | 7 tables, 4 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | AllocateCost (POSTING_NOT_ADMITTED), AllocateLandedCost (FORWARD_LINK_HELD), ExecutePeriodAllocationSlot (POSTING_NOT_ADMITTED), PublishPeriodAllocationSchedule (POSTING_NOT_ADMITTED) | READY; handoff/S10 |
| S11 TRE budget / commitments | 077 (provisional) | tests/b04-s11-postgres.mjs | 15 tables, 5 HELD stubs, 4 writers (D-30, D-33) | T-01..T-05 PASS, W-01..W-15 PASS, T-06 NOT_RUN (re-entry named) | ApproveFundingPlan (FORWARD_LINK_HELD), AssignRestrictedFund (FORWARD_LINK_HELD), CloseRestrictedFund (FORWARD_LINK_HELD), PublishCreditPolicy (BUILT, synthetic), RegisterBankInstrument (EVIDENCE_PRODUCER_HELD), ReleaseCommitment (BUILT RELEASE, synthetic; CONSUME HELD Q-2), ReserveHeadroom (BUILT, synthetic; TRE_COMMITMENT effect), PublishBudget (BUILT, synthetic), ValidateRestrictedSpend (FORWARD_LINK_HELD) | READY; handoff/S11 |
| S12 FIN consolidation / assets / tax; opening posting | 078 (provisional) | tests/b04-s12-postgres.mjs | 15 tables, 6 HELD stubs | T-01..T-05 PASS, T-06 NOT_RUN (re-entry named) | DefineConsolidationPerimeter (HELD_CONTRACT), GenerateConsolidatedClose (POSTING_NOT_ADMITTED), MatchIntercompany (POSTING_NOT_ADMITTED), RecognizeAssetEffect (FORWARD_LINK_HELD), PrepareAssetEffectBasis (FORWARD_LINK_HELD), PublishAssetBookVersion (FORWARD_LINK_HELD) | READY; handoff/S12 |

## Full suite (`tests/postgres.py`)

- Baseline on `1108f7c` (before any B04 file): PASS, exit 0, 12m59s.
- With S1 (065 and the S1 handoff patches applied locally): first run FAILED in `tests/b02-profile-activation-postgres.mjs`. Its
  no-ledger census lists `fin` among the ledger schemas "so a later one is counted", and pins the list as empty. The fix is
  `handoff/S1/b02-profile-ledger-schema.patch`, with the same value in the gate pin and the receipt fixture: `ledger_schemas: "fin"`,
  `ledger_rows` still 0. Rerun: PASS, exit 0, 13m02s; `b04_slices_postgres.b04_s1_postgres = pass`; `tools/b02_gates.validate` True;
  `function_ownership.changed` empty for 065; FK total 0/702; `python3 -m unittest tests.test_b02_gates` OK (132).
- With S1+S2 (066 and the S2 patches on top): PASS, exit 0, 13m20s; `b04_s2_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 065-066; FK total 0/711.
- With S1+S2+S3 (067 and the S3 patches on top): PASS, exit 0, 13m13s; `b04_s1/s2/s3_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 065-067; FK total 0/719; `python3 -m unittest tests.test_b02_gates` OK (132).
- 2026-12-11, after merging canonical `6927d0f` (B03 058-064 merged; canonical wins for every B03 file) into this branch, one
  direction: the S1-S3 patches apply cleanly on `6927d0f` (unchanged in content; NOTES now name `6927d0f` as the base). Full suite with
  065-067 and the S1-S3 patches on top of `6927d0f`: PASS, exit 0; `b04_s1/s2/s3_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 065-067; FK total 0/719; gate unit tests OK (132).
- With S1-S4 (068 and the S4 patches on top): PASS, exit 0, 13m18s; `b04_s1..s4_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-068; FK total 0/752 (+32 at 068); `ledger_schemas` "fin,inv"; gate unit tests OK (132)
- With S1-S5 (069 and the S5 patches on top): PASS, exit 0, 13m23s; `b04_s1..s5_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-069; FK total 0/783 (+31 at 069); gate unit tests OK (132)
- With S1-S6 (070 and the S6 patches on top): PASS, exit 0, 13m50s; `b04_s1..s6_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-070; FK total 0/931 (+148 at 070); gate unit tests OK (132)
- With S1-S7 (071 and the S7 patches on top): PASS, exit 0, 13m54s; `b04_s1..s7_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-071; FK total 0/1076 (+145 at 071); gate unit tests OK (132)
- With S1-S8 (072 and the S8 patches on top): PASS, exit 0, 13m25s; `b04_s1..s8_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-072; FK total 0/1091 (+15 at 072); `ledger_schemas` "fin,inv,pay"; gate unit tests OK (132)
- With S1-S9 (073 and the S9 patches on top): PASS, exit 0, 14m16s; `b04_s1..s9_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-073; FK total 0/1149 (+58 at 073); gate unit tests OK (132)
- With S1-S10 (074 and the S10 patches on top): PASS, exit 0, 14m15s; `b04_s1..s10_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-074; FK total 0/1175 (+26 at 074); gate unit tests OK (132)
- S11, first full run (075 as first generated): FAILED, exit 1. The B04 suites were not reached: the B02 configuration-engine
  suite failed H09 (P 52 pass / 1 fail), because the ApproveFundingPlan HELD message named `sim.forecast_version`, and H09's K-3 text scan
  treats `sim.` as a 055 G object. Fixed in B04 only (D-29): the message now says "forecast_version in schema sim", and lib T-02 runs
  the same scan over every slice stub (red on the old 075, green on the new one). H09 is green again (P 53 / 0). B02's test is unchanged.
- With S1-S11 (075 and the S11 patches on top): PASS, exit 0, 14m21s; `b04_s1..s11_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-075; FK total 0/1261 (+86 at 075); gate unit tests OK (132)
- With S1-S12 (076 and the S12 patches on top): PASS, exit 0, 14m38s; `b04_s1..s12_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-076; FK total 0/1373 (+112 at 076); gate unit tests OK (132)
- 2026-12-11, Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211 step 1 (D-32): merged canonical `565850d` (the merge of PR #58; its tree equals
  reviewed head `a5ca4b8`, whose run 48690976456 "B02 Protected DEV release verification" succeeded) into this branch, one direction. It
  brings the B03 held work `065_b03_e2_family_delta` (HW1, +5 FKs) and `066_b03_tracking_prerequisites` (HW2). B04 is renumbered
  067-078 (S1 067 ... S12 078, as the Lead's request names); S4-S12 are regenerated with the new numbers and are otherwise byte-identical;
  S1-S3 changed only in their numbers. The S1-S12 shared-file patches are regenerated on `565850d`, and applied in order they reproduce
  the tested shared files exactly. Full suite (SYNC3): PASS, exit 0, 16m02s; `b04_s1..s12_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 067-078; FK total 0/1378; gate unit tests OK. (The first sync run, SYNC2, exited 0 but `validate`
  failed: the B04 loop had been inserted inside the B03 loop of tests/postgres.py, before its `_cases` lines. Fixed in the S1 patch.)
- S11 writers, part 1 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211, D-30, D-31): PublishBudget and PublishCreditPolicy built on
  SYNTHETIC data. Red first (W-01..W-07 FAIL: no writer), then green. Full suite (S11W): PASS, exit 0, 16m06s;
  `b04_s1..s12_postgres = pass`; `validate` True; `function_ownership.changed` empty for 067-078; FK total 0/1378; gate unit tests OK.
- S11 writers, part 2 (D-33): ReserveHeadroom and ReleaseCommitment (RELEASE) with the E16 TRE_COMMITMENT effect; 058 guard K-3,
  commitment_event FK (+1, 0/1379), typed native-effect receipt branch. Red first (W-08..W-15 FAIL), then green; B03 S1 green with its
  patch. Full suite S11W2: EXIT 0 (16m11s), migrations unchanged during the run, validate True, all 12 B04 and 10 B03 suites pass, FK 0/1379 everywhere (enforcement 0/585), function_ownership 077 changed = ops.guard_b03_effect_insert() only (K-3 B04-S11, may_replace), violations [], gate unit tests 132 OK.
- S7 reclassification (D-34): the three S7 commands left as B04_NOT_ADMITTED have no synthetic writer without an invented value, so they
  carry their exact blocker: RecordPurchaseRequest DEMAND_SOURCE_HELD, PublishRFQ PURCHASE_REQUEST_SOURCE_HELD, AuthorizePurchase
  MASTER_CONTRACT_GAP. 073 regenerated (messages and HELD comments only). S7 suite green. Full suite S7R: EXIT 0 (16m51s), inputs unchanged during the run, validate True, all 12 B04 and 10 B03 suites pass, FK 0/1379 everywhere (enforcement 0/585), function_ownership for 067-078 only ops.guard_b03_effect_insert() at 077, violations [], gate unit tests 132 OK.
- S1-W1 (MC04 final verification 2026-12-11 §6 S1, D-36): native DefineFiscalPeriod and PublishChartOfAccounts with the
  CHART_OF_ACCOUNTS definition chain, DEMO only. Red first (F-11..F-14 FAIL on the old 067), then green. Four full runs failed before
  the green one, each on a check outside S1, all fixed in B04 or by a handoff patch: (1) the B02 capability suite pins the number of
  C/278 handler functions -> no new overload, the 065 overloads delegate to private fin producers; (2) B03 S1 S1-07 and (3) B03 HW1 used
  `account_definition_ref` as their "unadmitted family" example -> `b03-s1-test.patch` / `b03-hw1-test.patch` move it to
  `rate_rule_id`; (4) B04 S2 P-02 writer census -> now names DefineFiscalPeriod; (5) the receipt check (B02 isolation guard: no api
  body may match ILIKE `%synthetic_isolation_marker%`) -> two HELD texts reworded, and S1 F-14 now runs the same check. Full suite
  S1W1E: EXIT 0 (16m10s), inputs unchanged during the run, validate True, all 12 B04 and 10 B03 suites pass, FK 0/1379 (enforcement
  0/585), function_ownership 067 changed = api.open_evidence_intent, the two 065 C/278 overloads, pol.require_native_definition,
  pol.require_native_request (K-3 B04-S1 with HW1 -> B04-S1 handovers); 077 = ops.guard_b03_effect_insert(); violations [], gate unit
  tests OK. The S1-S12 patch chain was regenerated (S1 changed; S2-S5 fixture context and S11 K-3 context only) and reproduces the
  tested shared files.
- The shared files (governance, gates, fixture, tests/postgres.py, the B02 suite) are NOT committed on this branch. They are delivered only
  as the patches under `b04/handoff/<slice>/`, so the committed branch alone does not run the B04 suites.

## Summary (2026-12-11)

- **Working (2026-12-11, MC04 final verification adopted: CR-OWNER-SYNTHETIC-COMPLETE).** 6 of 79 commands have synthetic writers
  (S1: DefineFiscalPeriod, PublishChartOfAccounts; S11: PublishBudget, PublishCreditPolicy, ReserveHeadroom, ReleaseCommitment).
  Next in ruling order: the posting route (S1-W2), then S2, S3, S7, S4/S5, S8-S12. REAL-ONLY R1-R7 parts and the 20 required
  B05-B07 edges stay HELD.

- All slices S1-S12 are READY (READY_FOR_INTEGRATION as storage plus HELD commands): migrations 067-078 (provisional; 065-076 before the
  sync on `565850d`), 136 tables,
  70 HELD stubs, 6 synthetic writers (S1: DefineFiscalPeriod, PublishChartOfAccounts, D-36; S11: PublishBudget, PublishCreditPolicy, ReserveHeadroom, ReleaseCommitment; D-30, D-33), 4 held
  contracts with no route (79 commands; the ruling's B04 counts). Every other command is HELD with its exact reason and re-entry.
- Last full suite with S1-S12 (S1W1E, on `565850d` + S11 writers + S7 reclassification + S1-W1): PASS, exit 0; all 12 B04 and 10 B03
  suites pass; `validate` True; `function_ownership.changed`: 067 the five K-3 B04-S1 functions, 077 `ops.guard_b03_effect_insert()`;
  FK total 0/1379; gate unit tests OK.
- The handoff patch chain S1 -> S12, applied in order to the shared files of `565850d`, reproduces the tested shared files exactly.
- Nothing is admitted. Next: the Lead's one combined final MC04 verification (B03 exit + TR-01..TR-08 + B04 admission, ruling §7).
  Items for that packet: D-25, D-27, D-29 and D-33 in b04/DECISIONS.md.

## MC04 rulings

- 2026-12-11: `CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11` found on Drive at the S4 boundary. Verdict: CONDITIONAL GO; B04 is not
  admitted; one combined final MC04 verification for B03 exit and B04 admission, assembled by the Lead. Q-1, Q-2 and Q-3 are
  ACCEPT-MODIFIED and Q-4 is ACCEPT. Applied to S1-S3 and to every later slice as D-25 (Q-1..Q-4), D-26 (held contracts get no route,
  §4 A5) and D-28 (writers wait for admission, §0/§6). D-27 records the forward edges beyond the ruling's 16. Details: b04/DECISIONS.md and
  b04/design/Q1_FIN_GENESIS.md.
- Applying the ruling to S1-S3 (2026-12-11):
  - 065: `fin.journal.posting_route` (SUBLEDGER | MANUAL); `posting_basis_request_id` → `pol.action_request` (MANUAL only); basis
    digest required; `fin.journal_line.dimension_ref` NULL-only with no FK; HELD texts name the ruled routes.
  - 066 and 067: re-entry texts only.
  - S1 suite: Q-2/Q-3 preview cases and F-10 (Q-1(a) marker death, copied database, no-effect publish). Tenant B now has its own
    published route, so the cross-tenant request case is real.
  - Red first: the updated S1-S3 suites failed on the old 065-067 (exit 1). Then green: exit 0.
  - Full suite: PASS, exit 0, 13m12s; `b04_s1/s2/s3_postgres = pass`; `validate` True; `function_ownership.changed` empty for 065-067;
    FK total 0/720 (+1 at 065); gate unit tests OK (132). The S1-S3 handoff patches were regenerated: only the FK pins changed.
