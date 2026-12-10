# B04 readiness check (Step 0)

Date: 2026-12-10. Branch `b04/workspace` at `1108f7c`: `origin/b03/workspace` `c492456` plus canonical `5aa7c36` (PR #53) merged
one-way. Sources and their precedence are in `b04/README.md` section 3. Master R02 pins were checked: execution pack `585d500c…`,
tables `cae3bc34…`, commands `e2870d32…` (all OK).

## 0. Verdict

**B04 admission cannot be requested yet.** The verdict is about admission only: the pre-build can start. B04 stands on B03 (ADMITTED
in canonical `governance/B03.json`; 058–063 merged, 064 S5 still `b03/workspace` only; no B03 exit yet). Separately, the governance
records name items that must close before B04 admission, and most of them are outside this thread's authority:

1. **C029 / TR-01..TR-08** must all PASS before B04 admission is requested (MC04 tracking ruling, `governance/B02.json`
   `foundation_closure_register.mc04_rulings_2026_12_08.tracking`). The chain needs a minimal pre-B04 SIM/POL/RPT/OPS prerequisite
   under separate bounded authority. This thread does not build it ("do not build unadmitted B04 stock effects to obtain
   prerequisite proof").
2. **Nine gate-C carries in AWAIT_DECISION** (C004, C025, C026, C037, C038, C039, C043, C044, C046) are listed in
   `downstream_admission_preconditions.before_b04_admission.records` and need an MC04/Lane C disposition.
3. **Seven B04 parts** of earlier carries (C003, C005, C027, C029, C035, C036, C045) in
   `before_b04_admission.b04_parts`.
4. **B03 exit** with its receipt.

The pre-build continues anyway (Owner instruction 2026-12-10). Every slice keeps each of these held branches HELD, refused before any
write, until its trigger is met.

## 1. B04 scope from the Master

| Item | Count | Source |
|---|---|---|
| Tables owned | 136 (FIN 32, INV 45, PAY 19, PUR 26, TRE 14; Master layers 1–8 by intra-B04 FK) | `01_TABLE_DESIGN_CANDIDATE.json`; DAG `table_refs` |
| Commands | 79 in the DAG `action_refs`: 75 typed commands and 4 read/decision (PrepareRecallTraceSnapshot, TraceLotGenealogy, ValidateMaterialCompatibility, ValidateRestrictedSpend) | `02_COMMAND_DESIGN_CANDIDATE.json` |
| Source acceptance refs | 153 package refs; 337 command-level links | DAG record |
| Owned workflows | 9: WF-TRANSFER, WF-COUNT, WF-CONVERT, WF-PORT-CLEAR, WF-CLOSE, WF-FUND, WF-ADVANCE, WF-DISPOSITION, WF-QUALITY | `03_ALL_32_WORKFLOW_PACKAGE_CONTRACTS.json` |
| Held contracts routed to B04 | 13 (section 4) | DAG `held_contract_refs` |
| Exit gate | G1 exact balanced journal and quantity/cost reconciliations; G2 concurrent reservations; G3 3-way match; G4 rollback on injected failure; G5 one effect per occurrence; G6 manual payment without gateway | DAG record |
| Recovery rule | Disable posting on mismatch; preserve receipts; reconcile and use approved reversal/correction, never delete ledger | DAG record |

WF-COUNT, WF-CONVERT and WF-CLOSE need B07 to close end to end. Every B04 workflow is proven only in part at B04 exit (component
evidence) and end to end in B10 (MC04 16:08 A6). The B02 records for WF-CLOSE, WF-COUNT and WF-QUALITY are DEFERRED_WITH_REASON with
re-entry "B04 admission (owner package B04); end-to-end proof in B10".

## 2. Foundation tables from earlier packages

All 17 foundation tables that B04 points to already exist in migrations. The four B03 master tables:

| Table | Built in | Pre-build state | B04 FKs into it | Disposition for B04 |
|---|---|---|---|---|
| `mdm.item` | 062 (canonical) | Built, producer RegisterItem (C/169) under the B03 S3b holds | 8 | Plain composite FK. Measured effects only after a qualified native consumer (C032). |
| `mdm.item_variant` | 062 (canonical) | Built, **no producer**: `CHECK (false)` (C032; no public variant writer) | 2: `inv.stock_account.variant_id`, `inv.stock_lot.variant_id` | Both columns are nullable in the Master. B04 keeps them **NULL-only** (`CHECK (variant_id IS NULL)`, no FK) until a qualified variant producer exists. This is not a forward link; it is a C032 hold. Re-entry: C032. |
| `mdm.party` | 060 (canonical) | Built, producer RegisterParty | 13 | Plain composite FK. |
| `mdm.unit` | 061 (canonical) | Built; rows exist only under the live synthetic marker (Q-2(c)) | 22 | Plain composite FK. Quantities carry `uom_id`; no conversion is invented. |

The other 13: `sas.tenant`, `org.legal_entity`, `org.location`, `org.site`, `iam.principal`, `iam.scope_registry`,
`iam.scope_decision`, `pol.action_request`, `pol.policy_version`, `pol.registered_definition`, `pol.review_decision`,
`aud.evidence_receipt` (B01/B02), and `mdm.conversion` (062). The B03 support tables `ops.occurrence`, `ops.evidence_artifact`,
`ops.command_receipt`, `ops.committed_effect_slot` (058) and `ops.artifact_provenance` are built.

`ops.committed_effect_slot` and `ops.effect_binding` (058) refuse every insert (55000 EFFECT_KIND_NOT_ADMITTED), and each of the 15
typed target columns is NULL-only by its own named CHECK. B04 opens one kind at a time, only with its owning writer, by replacing the
B03 producer guard and dropping exactly that kind's `effect_binding_unadmitted_<col>` CHECK, then adding the native FK. That touches
two 058 objects, so it needs a K-3 handover (delivered as a handoff patch, `b04/DECISIONS.md` D-04).

## 3. The 16 forward links (FK into a later package)

Rule (MC04 16:08 C1): default CLOSED_OPTIONAL_LINK. The column exists, is nullable and is DB-enforced NULL
(`CHECK (<col> IS NULL)`), with no FK and no fake parent. The later package opens it with its own migration and tests. The typed
branch that needs a value is HELD.

| # | Edge | Target pkg | Master column | Proposed disposition |
|---|---|---|---|---|
| 1 | `fin.asset_effect_basis.asset_id → ast.asset` | B06 | required | **HELD**: table `CHECK (false)`; RecognizeAssetEffect HELD until B06 `ast.asset`. |
| 2 | `fin.tax_posting.rule_version_ref → cmp.tax_rule_version` | B07 | required | **HELD**: table `CHECK (false)`; tax posting waits for B07 (and C026). |
| 3 | `inv.fefo_exception.order_id → com.customer_order` | B05 | required | **HELD**: table `CHECK (false)`; ApproveFEFOException HELD until B05 (also DEF-B02-07). |
| 4 | `inv.quality_inspection.asset_id → ast.asset` | B06 | nullable | CLOSED_OPTIONAL_LINK. An inspection without an instrument asset is still recorded; the asset branch waits for B06. |
| 5 | `pay.payment_attempt.connection_ref → int.provider_connection` | B08 | nullable | CLOSED_OPTIONAL_LINK. G6 "manual payment without gateway" needs no provider; the provider branch is HELD until B08. |
| 6 | `pay.payroll_payment.payrun_id → hr.pay_run` | B06 | required | **HELD** (C044 proposes moving payroll payment to B06). Table `CHECK (false)`; RecordPayrollPayment and ReversePayrollPayment HELD. |
| 7 | `pay.payroll_payment.worker_id → hr.worker` | B06 | required | **HELD**, same as 6. |
| 8 | `pay.refund_case.return_id → com.return_case` | B05 | nullable | CLOSED_OPTIONAL_LINK, but the table is HELD anyway by row 9. |
| 9 | `pay.refund_case.(tenant_id,remedy_case_id) → com.customer_remedy` | B05 | required | **HELD**: table `CHECK (false)`; AuthorizeRefund and RecordVerifiedRefund HELD until B05. |
| 10 | `pay.tender_allocation.order_id → com.customer_order` | B05 | required | **HELD**: table `CHECK (false)`; SplitTender HELD until B05. Tender-to-open-item allocation (AllocateOpenItem) does not use this table and stays open. |
| 11 | `pur.grower_delivery.contract_id → agr.grower_contract` | B07 | required | **HELD**: table `CHECK (false)`; CertifyGrowerDelivery HELD until B07. |
| 12 | `pur.purchase_advance_case.worker_id → hr.worker` | B06 | required | **HELD**: table `CHECK (false)`; ResolveAdvance (WF-ADVANCE) HELD until B06. |
| 13 | `pur.trade_shipment.agreement_version_id → agr.agreement_version` | B07 | required | **HELD**: table `CHECK (false)`; RegisterTradeShipment, RecordTradeDocument and landed cost HELD until B07. |
| 14 | `tre.funding_plan.forecast_ref → sim.forecast_version` | B07 | nullable | CLOSED_OPTIONAL_LINK; forecast-based plan HELD until B07. |
| 15 | `tre.liquidity_projection.forecast_version_ref → sim.forecast_version` | B07 | required | **HELD**: table `CHECK (false)` until B07. |
| 16 | `tre.restricted_fund.agreement_version_id → agr.agreement_version` | B07 | required | **HELD**: table `CHECK (false)`; AssignRestrictedFund, ValidateRestrictedSpend and CloseRestrictedFund HELD until B07. |

Result: 4 CLOSED_OPTIONAL_LINK (rows 4, 5, 8, 14) and 12 HELD. The "Master column" value is the Master's `required` flag, read for
each column from `01_TABLE_DESIGN_CANDIDATE.json`. Where the column is required, a NULL-only column would make every row invalid and
would silently relax the Master. So those edges are HELD: the table is built as storage with `CHECK (false)` (no producer) and no FK,
and its commands refuse 55000 before any write. No placeholder target is created. Whether MC04 prefers instead to relax a required
column to nullable NULL-only (a Master change) is question Q-4.

Earlier packages' links **into** B04 (`governance/B03.json` FE-044..FE-080): FE-044..066 are CLOSED (NULL-only), FE-067..080 are HELD
(`ops.effect_binding` typed targets). B04 opens one of them only when its owning writer and atomic effect basis are built and tested.
Each opening is a K-3 change to an earlier migration (058 for FE-067..080, 055 for FE-051..066), delivered as a handoff.

## 4. The 13 held contracts routed to B04

All are `HELD_NO_ROUTE_OR_GRANT_ADMISSION` in the Master. B04 pre-build registers none of them as SUPPORTED. Each gets either no
public function, or a validated stub that refuses 55000 before authority, with its re-entry. The suites prove the no-write refusal.

| Contract | Held version (DAG) | B04 treatment |
|---|---|---|
| ExtendRecallScope | 0.24r-held-direct | HELD (INV `inv.recall_case`; C043) |
| CloseRecall | 0.24r-held-direct | HELD (INV `inv.recall_case`; C043) |
| RecordRecallDisposition | 0.24r-held-direct | HELD (INV `recall_disposition`; C043) |
| CertifyFinancialSourceLine | 0.24r-held-direct | HELD |
| PublishAssetDepreciationSlot | 0.24r-held-direct | HELD |
| PublishVerifiedShipmentManifest | 0.24r-held-direct | HELD |
| AttributeVerifiedRefundRemainder | 0.24r-held-direct | HELD |
| CorrectFinancialSourceAttribution | 0.26r-held-direct-response-normalized | HELD |
| CorrectProcurementSpendAttribution | 0.26r-held-direct-response-normalized | HELD; also `07e35r_held_versions` DENY_NO_BUILD |
| CorrectVerifiedRefundAttribution | 0.26r-held-direct-response-normalized | HELD |
| RecordSupplierClaimEvidence | 0.26r-held-direct-response-normalized | HELD |
| PrepareSupplierClaimRecognitionBasis | 0.26r-held-direct-response-normalized | HELD |
| RecognizeCertifiedSupplierClaim | 0.26r-held-direct-response-normalized | HELD; also DENY_NO_BUILD |

The domain and aggregate are shown only where the command candidate file names them (the three recall contracts). The other ten
are defined in the unified held-design registry that `02_COMMAND_DESIGN_CANDIDATE.json` points to
(`e24r_held_registry: ../closure/02_UNIFIED_HELD_DESIGN_REGISTRY.json`); their storage tables are built with `CHECK (false)` in the
slice that owns the table, and no public function is registered for them.

`07e35r_held_versions` also marks RecognizeSupplierCreditNote DENY_NO_BUILD for its held version: no build of that version.

## 5. Carries that must be met before B04 admission

"Test" names the proof that closes the item. Rows marked **(this thread)** are things the pre-build proves. Rows marked
**(MC04/Lead)** are rulings or other packages' work; the pre-build only keeps the affected branch HELD and proves that refusal.

### 5.1 `governance/B02.json` `downstream_admission_preconditions.before_b04_admission`

| Record | State / gate | Re-entry wording | What B04 pre-build does | Test |
|---|---|---|---|---|
| C004 | AWAIT_DECISION / C | Before B04 admission; B05/B06/B07/B08 consumer re-entry | Exact FE list for B04 is section 3. (MC04/Lead) | readiness §3 table; the gate's FE census |
| C025 | AWAIT_DECISION / C | Before B04 posting, B05–07 consumers/B09 recovery | Accounting design deltas (opening C035, dimensions C037, costing C039, payroll C044). Posting writers stay HELD until ruled. (MC04/Lead) | S1 suite: public PostJournal refuses 55000 before writes |
| C026 | AWAIT_DECISION / C | Before B04 regulated writer, B07 pack, B12 operation | No regulated (tax/Mushak) writer in pre-build; `fin.tax_posting` CHECK (false). (MC04/Lead) | S-suite census: tax_posting 0 rows, insert refused |
| C037 | AWAIT_DECISION / C | Before first B04 posting and B06/B07 consolidation | Journal-line dimensions: Master request has `dimension_ref`, table has no column. MC04 question Q-3. | S1 suite: dimension_ref refused 55000 until ruled |
| C038 | AWAIT_DECISION / C | Before B04 tender, B05 counter, B08 adapter | Local wallet tender kinds: tender kinds limited to the Master's; MANUAL_WALLET not invented. (MC04/Lead) | PAY slice: unknown tender kind refused |
| C039 | AWAIT_DECISION / C | Before B04 admission/interface; B05 manufacture | INV production port: no B05 port opened in B04 pre-build. (MC04/Lead) | INV census: no production movement kind |
| C043 | AWAIT_DECISION / C | Before B04 recall interface, B05 food use, B09 export | Recall held contracts stay HELD (section 4). (MC04/Lead) | recall slice: held stubs refuse |
| C044 | AWAIT_DECISION / C | Before B04 PAY port and B06 payroll | Payroll payment HELD (FE rows 6–7). (MC04/Lead) | PAY slice: payroll_payment CHECK (false) |
| C046 | AWAIT_DECISION / C | Before B04 dependent interface, B05/B06 agreements, B07 domain | Agreement-linked tables HELD (rows 13, 16). (MC04/Lead) | `CHECK (false)` insert refusal tests |
| C003 (B04 part) | AWAIT_DECISION / A | B03/B07 franchise; B04+ other FE rows | Section 3 dispositions. (this thread) | FK census, NULL-only tests |
| C005 (B04 part) | DEFERRED_WITH_REASON | B03/B04 and later consumer | Every B04 forward FK has a disposition; none stands on an unadmitted parent. (this thread) | `package_gate.py` A2/A3 on the B04 migrations; restored FK census 0 unvalidated |
| C027 (B04 part) | DEFERRED_WITH_REASON | B04 native effects | Each effect kind opens only with its owning writer, atomic slot+binding+receipt (G5). (this thread) | per-slice: one effect per occurrence, injected rollback leaves nothing |
| C029 (B04 part) | HELD | TR-01..TR-08 before B04 admission; B04 lot/expiry | Stock lot/expiry writers HELD; `inv.stock_lot` storage only; untracked stock uses `lot_id` NULL. (MC04/Lead for TR chain) | INV suite: lot insert refused 55000 PREVIEW_CHAIN_HELD-family reason |
| C035 (B04 part) | HELD | Before B04 opening posting | C22 ApproveOpening native INV/FIN posting stays HELD until cutoff, mapping, original lot/open-item/cost/cash basis, exact review, atomic journal/movement/receipt and recovery are proven. (this thread later; B03 S5 first) | opening slice (last): HELD refusal now |
| C036 (B04 part) | HELD | Before B04/B05 report acceptance | Trial balance and stock reports only as UNKNOWN/PARTIAL coverage until qualified; no measured zero. (this thread later) | report read tests |
| C045 (B04 part) | DEFERRED_WITH_REASON | Before first affected B04/B06 operation; B02 hard floor | Every review in B04 uses the B02 quorum and another-person verification; no self-review. (this thread) | per-slice self-review refusal 42501 |

### 5.2 Other carries naming B04

| Record | Source | Requirement | Test |
|---|---|---|---|
| C024 (Q-E2 option c) | B02 held_reentry.C024; 16:08 ruling; 056 | Before the first B04 money writer: native same-tenant amount/currency/digest derived in the locked transaction, through `api._enforce_native_effect`; no caller-basis ALLOW. 056(c) native cap semantics before the first money writer. | Money-writer suites: understated amount (10 vs 100), wrong currency, missing/forged basis or approval, below threshold, exactly at threshold/cap, revocation between approval and commit, changed payload, direct helper call denied, same-key retry, injected rollback |
| C006 | B03 carried; MC04 1yIAjyfw §4 | Financial recovery before B04 posting/exit: reuse the PG17 restore harness; no schedule | restore-equivalence test of the ledger slice (pg_dump → restore → same balances, constraints validated) |
| C011 | B02 carried | B02 exit; B09/B11 RT1 re-entry. B04 keeps the synthetic isolation marker; no operational root | marker tests unchanged |
| C022 | B02 carried | Before each affected migration: dependency check and FK census | each B04 migration's prerequisite DO-block; restored FK census |
| C023 | B02/B03 carried | B03/B04 applicable family before the first writer needing it; Publish/Reset configuration stays HELD | no B04 writer reads an unadmitted configuration family |
| C032 | B03 carried; MC04 1yIAjyfw | B04 measured effects only after a qualified native consumer; no public variant writer | variant columns NULL-only; quantity in item base unit only |
| DEF-B02-07 / DoD 16 | B02 safe_defer_candidates; readback §3.4 | PublishBoundedException + `pol.bounded_exception_binding` before the first rule family with an exception branch, before B04 | ApproveFEFOException (the first B04 exception family) stays HELD (also FE row 3); no bounded-exception binding invented |
| DoD 11 | readback §3.4 | B04 first economic effect: exact native Q-E2 basis, atomic effect/receipt and refusal | same as C024 |
| 40P01 recovery | readback §3.3 | Before the first concurrent writer adapter: forced deadlock, no partial effect | G2 concurrent reservation suite includes a forced 40P01 case |
| WF-CLOSE, WF-COUNT, WF-QUALITY | B02 workflow records | B04 admission (owner package B04); end-to-end in B10 | component suites only; never labelled E2E |
| WF-GROUP | 16:08 | Re-entry before B04 DefineConsolidationPerimeter (B02 ChangeGroup not built, DEF-B02-01) | DefineConsolidationPerimeter HELD |
| ResolveScope amount/currency | B02 milestone C held.1 | Amount/currency with a native effect basis (B04 money) | money writers resolve scope with server-derived amount only |
| R-08 ancestor-scope inheritance | B02 milestone C held.0 | Switch OFF, fail closed, B03/B04 follow-on | no B04 writer relies on inheritance |
| IssuePlatformInvoice; TransitionPlatformSubscription paid branches | B02 actions.54; Q-E2 | Need B04 FIN/PAY parents plus G-PAID Owner approval | stay HELD; not opened by B04 pre-build |
| C22 ApproveOpening | 1RD7w8pi §1.2; B03 command_tests | Native INV/FIN posting is B04; no PostOpeningBatch, no APPROVED-only rename | opening slice; HELD until C035 met |

## 6. Missing producers and new technical gaps (go to MC04_QUESTIONS.md)

- `fin.fiscal_period` has **no producer command** anywhere in the Master (0 commands write it), but `fin.journal`, close and
  allocation need it. → Q-1.
- `fin.account` has no direct writer; PublishChartOfAccounts takes an `account_definition_ref` (a `pol.registered_definition`), and
  no chart-of-accounts definition family is admitted (E-2 whitelist has five other families). → Q-1.
- PostJournal requires `posting_basis_id`, which no table carries (the table has `posting_basis_digest` only). → Q-2.
- PostJournal lines carry `dimension_ref`; `fin.journal_line` has no such column (C037). → Q-3.
- Twelve forward FK columns are required in the Master; C1's NULL-only rule cannot apply without relaxing them. → Q-4.

## 7. What the pre-build can prove before admission

The DB-level halves of G1 (balanced journal by deferred constraint, immutable lines, open-period lock), G2 (reservations under
concurrency, no oversell), G4 (injected failure leaves nothing), G5 (unique effect slot per occurrence) and quantity conservation in
`inv.movement`, all on synthetic data under the synthetic marker. G3 (3-way match) and G6 (manual bank tender) follow in the PUR and
PAY slices; neither depends on a HELD forward edge. Anything whose public command waits for an MC04 ruling stays HELD, and the suites prove that refusal.
