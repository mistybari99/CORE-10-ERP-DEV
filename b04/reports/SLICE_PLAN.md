# B04 slice plan (Step 0)

Order follows the Master's intra-B04 FK layers (a table only after everything it stands on) and the instruction: ledger and fiscal
core first, then stock, procurement, payments and treasury. Migration numbers are provisional, from 065; the Lead assigns the final
ones. One migration and one suite per slice: `migrations/0NN_b04_<slice>.sql`, `tests/b04-<slice>-postgres.mjs`, receipt key
`b04_<slice>_postgres`.

Common to every slice:

- Tables follow the 062 conventions: tenant-scoped composite FKs `ON DELETE RESTRICT`, every FK led by an index, `UNIQUE (tenant_id,id)`,
  FORCE RLS on `aud.rls_tenant()`, `REVOKE ALL FROM PUBLIC`, SELECT (and INSERT only where a producer exists) to `c10_definer`,
  append-only trigger on posted facts, producer guard naming the HELD reason and re-entry.
- A table with no admitted producer in the slice carries `CONSTRAINT <t>_unadmitted CHECK (false)`.
- Forward links: READINESS_CHECK §3. Variant columns NULL-only (C032). `lot_id` columns: lot branch HELD (C029); untracked stock uses
  NULL.
- Every writer: the B02 writer conventions (bound subject, strict jsonb shape, HELD branches before authority, tenant ACTIVE, payload
  hash, `_mint_scoped`, `sas.resource_admission`, advisory lock, replay via `ops.command_receipt`, occurrence + receipt + rows + audit).
- Money writers (C024): amount, currency and digest are derived server-side from durable native facts in the locked transaction and
  checked through `api._enforce_native_effect` with an approved `pol.action_request`; action registered MONETARY. Negative tests:
  READINESS_CHECK §5.2 C024 row.
- An effect kind opens only with its owning writer: slot + binding + effect row + receipt in one transaction (G5). Each opening is a
  K-3 handover on 058, delivered under `b04/handoff/<slice>/`.
- Every suite has: injected-failure rollback (G4), same-key replay, changed-payload conflict, wrong tenant, no grant, self-review
  refusal where a review applies (C045), direct table write refusal, pg_dump restore equivalence where the slice holds posted facts
  (C006).

## S1 — FIN ledger core (065)

| | |
|---|---|
| Tables | `fin.fiscal_period`, `fin.account_plan`, `fin.account`, `fin.fx_rate_version`, `fin.journal`, `fin.journal_line` |
| Commands | PostJournal (C/46), ReverseJournal (C/47), PublishChartOfAccounts (C/231), PublishFXRate (C/154) |
| Built | Storage with all Master invariants: balanced journal by a deferred constraint trigger (sum debit_base = sum credit_base per journal at commit), exactly one positive side per line, FX rate > 0, account entity = journal entity, account ACTIVE, period OPEN and covering the posting date, no period overlap per entity (exclusion constraint), unique `(tenant, entity, occurrence, effect_kind, effect_slot)`, immutable journal and lines, reversal by link only (`original_journal_id`, one reversal per journal). Private posting engine `api._post_native_journal` (definer-only) that writes journal + lines + FIN_JOURNAL effect slot + binding atomically. |
| Synthetic fixtures | `api._publish_synthetic_fiscal_period` and `api._publish_synthetic_account`, bound to the live synthetic marker, definer-only, no receipt or actor (Q-2(c) precedent; MC04 Q-1 asks to confirm). |
| Tests | G1 balanced/unbalanced at commit; one side; FX ≤ 0; closed or missing period; account of another entity; cross-tenant FK; duplicate effect slot (G5); injected failure after lines (G4); UPDATE/DELETE/TRUNCATE refused; direct insert by app roles refused; restore equivalence (C006). |
| Holds | PostJournal public route 55000 POSTING_BASIS_NOT_RULED (Q-2; also C025, C037, C024). ReverseJournal public route HELD with PostJournal (needs a posted journal and the same basis rule). PublishChartOfAccounts 55000 ACCOUNT_DEFINITION_FAMILY_NOT_ADMITTED (E-2: no chart family; Q-1). PublishFXRate 55000 FX_SOURCE_EVIDENCE_NOT_ADMITTED: `source_evidence_id` must be a qualified FX source artifact, and its producer C/299 RegisterEvidenceArtifact is HELD (B03 058, D-14; the E-1 ruling admitted only the opening and consent pairs). `dimension_ref` refused (Q-3, C037). |

## S2 — FIN period close and reopen (066)

| | |
|---|---|
| Tables | `fin.close_snapshot`, `fin.period_reopen` |
| Commands | ClosePeriod (C/50), ReopenPeriod (C/235) |
| Built | Close locks posting (the S1 engine refuses a CLOSED period); trial-balance hash over the period's lines; immutable snapshot; reopen only by an approved linked review (another person, C045) that names the snapshot. |
| Tests | Post after close refused; reopen without review / self-review refused; snapshot hash equals recomputed hash; concurrent close vs post (one wins, no half state). |
| Holds | `reconciliation_ref → aud.evidence_receipt` must be a real receipt; if no native producer for the close evidence exists, ClosePeriod stays HELD and only the lock is proven. WF-CLOSE stays component-only (B10). |

## S3 — FIN open items (067)

| | |
|---|---|
| Tables | `fin.open_item`, `fin.open_item_allocation` |
| Commands | RecognizeReceivable (C/49), AllocateOpenItem (C/201), ReverseTenderAllocation (C/262) |
| Built | Open item from a posted journal line; outstanding derived from allocations only; allocation positive and not above open amount; FIN_OPEN_ITEM and FIN_OPEN_ITEM_ALLOCATION effect kinds. |
| Holds | AllocateOpenItem needs a verified `pay.tender` → depends on S8; until then HELD. RecognizeReceivable is a money writer (C024). |

## S4 — INV stock core, untracked (068)

| | |
|---|---|
| Tables | `inv.stock_lot` (storage only), `inv.stock_account`, `inv.movement`, `inv.movement_reversal`, `inv.reservation`, `inv.reservation_event`, `inv.custody_record` |
| Commands | ReserveStock (C/27), ReleaseReservation (C/206), ReverseStockMovement (C/209) |
| Built | Quantity conservation per effect slot; available = on hand − active reservations, locked per stock account; reservation events append-only with before/after remaining; INV_MOVEMENT and INV_RESERVATION effect kinds. |
| Tests | G2: N concurrent reservations on one account never oversell; forced 40P01 deadlock leaves no partial effect (readback §3.3); G4; reversal links once. |
| Holds | `inv.stock_lot` CHECK (false) and every `lot_id` NULL (C029, TR-01..08). Variant NULL-only (C032). Movement producer other than reversal/reservation waits for S5/S7 writers. |

## S5 — INV transfer, issue, bin move, count (069)

Tables `inv.transfer`, `inv.transfer_line`, `inv.stock_issue`, `inv.bin_move`, `inv.count_session`, `inv.count_observation`,
`inv.count_discrepancy`, `inv.count_adjustment`, `inv.count_adjustment_line`. Commands DispatchStock, ConfirmReceipt, IssueStock,
MoveStockWithinSite, RecordCount, ApproveCountAdjustment. Holds: serial tables (S6) not used; count adjustment finance variance only
through the S1 engine; WF-COUNT component-only.

## S6 — INV serial, pack, quality, recall (070)

Tables `inv.serial*` (7), `inv.pack_unit`, `inv.pack_input_line`, `inv.pack_residual_line`, `inv.quality_inspection`,
`inv.quality_inspection_review`, `inv.quality_sample_observation`, `inv.quality_hold`, `inv.lot_genealogy_edge`,
`inv.lot_receipt_origin`, `inv.fefo_exception`, recall tables (11). Commands RecordInspection, PlaceQualityHold, ReleaseQuality,
RecordDisposition, PackStock, OpenRecall, PrepareRecallTraceSnapshot, TraceLotGenealogy, ValidateMaterialCompatibility. Holds: most
of this slice stands on lots → HELD (C029); recall held contracts (C043); FEFO exception (FE row 3, DEF-B02-07); quality asset link
CLOSED_OPTIONAL_LINK. Expected outcome: mostly storage + HELD refusals; lot-free quality hold on a stock account if the Master allows.

## S7 — PUR procure-to-pay (071)

Tables `pur.purchase_request`, `pur.rfq`, `pur.supplier_quote`, `pur.supplier_qualification`, `pur.purchase_order`,
`pur.purchase_line`, `pur.receipt_evidence`, `pur.receipt_line`, `pur.invoice_match`, `pur.invoice_match_line`,
`pur.invoice_receipt_allocation`, `pur.purchase_close`, `pur.supplier_return`, `pur.supplier_return_line`, `pur.noninvoice_credit_basis*`,
`pur.supplier_credit_note`, `pur.supplier_credit_line`. Commands RecordPurchaseRequest, PublishRFQ, RecordSupplierQuote,
ApproveSupplierQualification, AuthorizePurchase, RecordReceiptEvidence, MatchSupplierInvoice, ClosePurchaseOrder,
ReturnSupplierGoods, RegisterNonInvoiceSupplierCreditBasis. Tests: G3 3-way match (PO qty/price × receipt × invoice, tolerance as a
setting with no default tolerance, i.e. exact match required). Holds: trade shipment, manifest, grower delivery, advance (FE rows 11–13);
supplier claim held contracts; RecognizeSupplierCreditNote held version DENY_NO_BUILD.

## S8 — PAY tenders and manual payment (072)

Tables `pay.bank_account`, `pay.payment_attempt`, `pay.tender`, `pay.cash_shift`, `pay.cash_custody`, `pay.clearing_item`.
Commands RecordManualBankTender, RecordCashTender, RecordCashHandover, ManageCashShift, ResolveDiversion, RecordVerifiedCapture
(provider branch HELD). Tests: G6 manual bank payment with no gateway, no provider connection; unknown is not failure; cash shift
expected vs counted variance (WF-CLOSE example 220 vs 215 = −5 as a test, not a default). Holds: provider branch (B08), local wallet
kinds (C038), payroll (C044).

## S9 — PAY bank statement, settlement, refund (073)

Tables `pay.bank_statement`, `pay.bank_statement_line`, `pay.settlement`, `pay.bank_match`, `pay.bank_match_allocation`,
`pay.tender_allocation*`, `pay.refund_case`, refund tables, `pay.check_slice_reversal`. Commands ImportBankStatement,
MatchBankStatement, MatchSettlement. Holds: refund case (FE row 9), tender allocation (FE row 10), payroll payment (rows 6–7).

## S10 — FIN costing (074)

Tables `fin.cost_layer`, `fin.actual_cost_pool`, `fin.cost_allocation_source_line`, `fin.cost_allocation_line`,
`fin.landed_cost_basis`, `fin.period_allocation_schedule`, `fin.period_allocation_line`, `fin.project_cost_line_basis`. Commands
AllocateCost, PublishPeriodAllocationSchedule, ExecutePeriodAllocationSlot. Holds: landed cost (trade shipment HELD); costing method
deltas (C039); `method_version_ref` must be an admitted registered definition.

## S11 — TRE budget, commitments, policies (075)

Tables `tre.budget_envelope`, `tre.spend_commitment`, `tre.commitment_event`, `tre.commitment_purchase_basis`,
`tre.actual_spend_allocation`, `tre.commitment_restoration_binding`, `tre.credit_policy`, `tre.reserve_policy`, `tre.bank_instrument`,
`tre.funding_plan`. Commands PublishBudget, ReserveHeadroom, ReleaseCommitment, PublishCreditPolicy, RegisterBankInstrument,
ApproveFundingPlan. Holds: restricted fund, fund close, liquidity projection (FE rows 15–16); spend attribution correction (held).

## S12 — FIN consolidation, assets, tax, claims; opening posting (076)

Tables `fin.consolidation_perimeter`, `fin.consolidated_close`, `fin.intercompany_match`, asset tables (6), `fin.tax_posting`,
`fin.certified_source_line`, `fin.source_attribution_correction`, supplier claim tables. Commands DefineConsolidationPerimeter,
GenerateConsolidatedClose, MatchIntercompany, PublishAssetBookVersion, PrepareAssetEffectBasis, RecognizeAssetEffect. Holds:
WF-GROUP / DEF-B02-01 before DefineConsolidationPerimeter; C037; asset effect (FE row 1); tax (row 2, C026); all held contracts.
C22 ApproveOpening native posting (C035) is planned here as the last item, after B03 S5 is merged and the C035 prerequisites exist.

## Realistic expectation

S1 is the foundation for everything else and is built first. Later slices depend on rulings (Q-1..Q-4), on gate-C carries and on
other packages; each is built as far as its holds allow, and STATUS.md says exactly which parts are READY and which are HELD.
