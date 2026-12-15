# B04 pre-build — technical decisions

Each entry: the choice, why, and what would undo it. Business choices are not decided here; they become settings with the safest
default. Questions that need an MC04 ruling are in `b04/reports/MC04_QUESTIONS.md`.

- **D-01 Base and sync.** `b04/workspace` from `origin/b03/workspace` `c492456`, then canonical `5aa7c36` merged one-way (`1108f7c`).
  Canonical wins for 058–063, their suites and `tests/lib-b03.mjs`; the b03 version is kept for S5 (064) and the `b03/` records.
  Exact-head CI: run 48544746008 on `5a7d550`, whose tree equals `5aa7c36`'s (the tree-identity convention B03 used).
- **D-02 Numbering.** Provisional migrations 065 onward, one per slice, in SLICE_PLAN order. The Lead renumbers.
- **D-03 Forward links.** C1 default for nullable columns (CLOSED_OPTIONAL_LINK, NULL-only CHECK, no FK). Required columns: HELD,
  table `CHECK (false)`, pending Q-4. Variant columns NULL-only (C032). `lot_id` NULL with the lot branch HELD (C029).
- **D-04 Opening an effect kind** (not used by S1, D-07). 058 makes every kind refuse (trigger `guard_b03_effect_producer`, function
  `ops.guard_b03_effect_insert`) and every typed binding column NULL-only. A B04 slice that owns a kind: (1) drops that kind's
  `effect_binding_unadmitted_<col>` CHECK and adds the composite FK to its table; (2) replaces the producer trigger on the three 058
  tables with one B04 guard that admits only the kinds opened so far and only from `c10_definer`. Both touch 058 objects: K-3
  handover 058 → B04 slice, delivered as `b04/handoff/<slice>/governance-K3.patch`. The B03 function is left in place (not replaced),
  only its trigger is swapped, so 058's code is unchanged.
- **D-05 Private engines.** A posting engine is a private `api._…` definer function (no app or PUBLIC EXECUTE), reached only from an
  owning writer in the same transaction. No nested public dispatch (E14).
- **D-06 Synthetic fixtures for FIN masters.** Pending Q-1(a): `api._publish_synthetic_fiscal_period` and
  `api._publish_synthetic_account` follow 061's `api._publish_synthetic_unit` (live synthetic marker, definer-only, no receipt). If MC04
  rejects Q-1(a), they are removed before integration and the S1 positive tests become HELD.
- **D-07 S1 has no posting engine; the journal is physically HELD.** MC04 Q-E2 (B02) rules that a caller-supplied amount is not an effect
  basis, and the B02 effect-basis suite does not fabricate a native producer even in tests (design O-6). A manual journal has no native fact
  behind it, and posting_basis_id has no target table (Q-2). So `fin.journal` and `fin.journal_line` carry `journal_unadmitted` /
  `journal_line_unadmitted CHECK (false)`, no write policy and no INSERT grant, and PostJournal / ReverseJournal are HELD stubs. The posting
  engine, the FIN_JOURNAL effect-kind opening on 058 (D-04) and the committed-posting tests move to the first owning journal writer (S3
  RecognizeReceivable or S7 invoice posting) or to the Q-2 ruling, whichever comes first. This follows the SLICE_PLAN rule that a kind opens
  only with its owning writer. Undo: an MC04 ruling that admits a manual posting basis.
- **D-08 Period coverage by UTC date.** A journal's `posted_at` must fall in its period by `(posted_at AT TIME ZONE 'UTC')::date`. The Master
  gives the period as dates and the posting time as an instant, but names no time zone. The entity's reporting time zone is a business
  setting that does not exist yet (`org.locale_policy` carries no finance time zone). UTC is fixed and auditable. Undo: a per-entity finance
  time-zone setting, with the trigger reading it.
- **D-09 Line amounts are magnitudes.** `transaction_amount > 0`; the side is carried only by `debit_base` / `credit_base` (exactly one
  positive). The Master's `transaction_amount` pattern allows a sign, but a signed amount on a one-sided line would state the side twice.
  Base rounding (`transaction_amount × fx_rate` → 8 decimals) is not a storage check: it belongs to the posting engine (D-07).
- **D-10 `journal.review_id` NULL-only.** The Master lists `review_id` without a foreign key target. A uuid with no parent is a dangling
  reference, so it is `CHECK (review_id IS NULL)` (`journal_review_unadmitted`) until a journal review route is ruled (Q-2, C045).
- **D-11 Lines only in the posting transaction.** A posted journal is immutable, so no line may be appended later even if balanced. The
  journal BEFORE INSERT trigger registers the journal id in the transaction-local setting `c10.b04_journal_xact`, and a line insert requires its
  journal there (`journal_line_outside_posting_transaction`). A local setting reverts on savepoint rollback. The setting is session-writable,
  but only `c10_definer` can ever insert lines (no other grant), and a definer writer inserts lines only for the journal it just created.
  Undo: a better primitive (for example, the journal carries its own line count).
- **D-12 B04 test harness.** `tests/lib-b04.mjs` is the B03 harness plus a `beforePin` hook. The B02 restricted policy pipeline (genesis
  route → review → register → publish → adopt) runs unbound, so it must run before the provider key is pinned. The S1 preview names a REAL
  published and adopted PostJournal policy version that way, never a fabricated parent. `tests/lib-b03.mjs` is not changed.
- **D-13 K-3 slice names.** B03 already uses S1..S5 in `thread_contracts.K-3.migrations`, and the gate refuses a slice name with two
  migrations. So B04 slices are named `B04-S1`, `B04-S2`, and so on.
- **D-14 hold_lifted_preview for HELD storage.** The invariants of a HELD table are still proven, B02 effect-basis style: in ONE transaction
  that is always rolled back, only the named `*_unadmitted` CHECKs are dropped; every trigger, key and FK stays on. Deferred checks are fired
  per probe with `SET CONSTRAINTS ALL IMMEDIATE`. These results are `acceptance:false`: they show the storage is ready, not that a command
  works.
- **D-15 `close_snapshot.reconciliation_ref_kind` = `aud.evidence_receipt`.** The Master enum names four kinds (`ops.evidence_artifact`,
  `aud.evidence_receipt`, `aud.verification_case`, `fin.close_snapshot`), but its only foreign key targets `aud.evidence_receipt`. A kind
  that disagrees with the FK would label a receipt as something else, so the column is constrained to the one kind the FK enforces. Undo: an
  MC04 / Lane C correction that gives the other kinds their own typed reference columns.
- **D-16 One reopen per close snapshot.** `UNIQUE (tenant_id, close_snapshot_id)` on `fin.period_reopen`. A reopen opens a correction window
  for one closed state; closing again writes a new snapshot (`close_snapshot_version_unique` on tenant, entity, period, version), which can
  itself be reopened once. The Master does not say how many times one snapshot may be reopened; once is the safest reading. Undo: a ruling
  that allows repeated reopen of one snapshot.
- **D-17 Open item of its line's entity and currency.** `fin.open_item` names a `journal_line_id`. A trigger refuses an open item whose
  `entity_id` is not the journal's entity (`open_item_line_not_in_entity`), or whose `currency` is not the line's currency
  (`open_item_currency_not_line_currency`). One open item per line (`open_item_one_per_line`). The Master gives the columns but not how they
  relate; any other reading would let a receivable sit in a different book or currency than the posting that created it. Undo: a ruling that
  one line may carry several open items (instalments), which would also need a split rule.
- **D-18 Over-allocation is checked under a per-open-item advisory lock.** The Master says net allocated never exceeds the original amount and
  a reversal never exceeds its allocation. Both are checked in a BEFORE INSERT trigger on `fin.open_item_allocation`, which first takes
  `pg_advisory_xact_lock(hashtextextended('fin.open_item:'||tenant||':'||open_item, 0))`, so two concurrent allocations of one open item
  serialize. There is no stored balance; outstanding = original − forward + reversed. A reversal must name a forward allocation of the SAME
  open item and is never itself reversed. The cross-session race is NOT_RUN (O-06): it can only be driven once a writer exists. Undo: a
  row lock on the open item, once an allocation writer exists and owns that lock.
- **D-19 S4–S12 storage is generated from the Master.** The nine later slices hold 126 Master tables and 70 commands. Writing that DDL by hand
  would invite drift. `b04/design/gen_storage.py` emits each slice migration and its spec (`b04/design/<slice>.json`) straight from the
  locked R02 table and command designs: columns, types, NOT NULL, enum, pattern and length checks, unique keys, FKs `ON DELETE RESTRICT`
  with explicit names, an index leading every FK, FORCE RLS, a definer SELECT policy, the append-only trigger, `REVOKE ALL FROM PUBLIC`.
  Every generated table is physically HELD (`<t>_unadmitted CHECK (false)`, no write policy, no INSERT grant), because the pre-build admits
  no producer. The migrations say GENERATED; a change goes through the generator, not by hand. `tests/lib-b04-storage.mjs` checks the
  database against the spec, and the spec against nothing else. The Master is the only source.
- **D-20 Forward links (MC04 Q-4 recommended reading, until ruled).** A column whose FK target is owned by a later package has no FK. If
  the column is optional, it is a CLOSED_OPTIONAL_LINK, `CHECK (col IS NULL)`. If it is required, the Master's NOT NULL is kept and the
  table is HELD; the column is never relaxed to nullable. The later package adds the exact FK. The Master has 22 such targets when both of
  its FK formats are read.
- **D-21 Typed references get no FK.** A polymorphic reference (`<x>_ref` with `<x>_ref_kind`, or a field marked `typed`) has no single
  target, so no FK. Its kind enum is constrained. The writer validates kind and target, as in B03.
- **D-22 K-1 kind and HELD reasons.** A command is registered MONETARY if its request carries an amount, price, limit or currency, or if
  its Master effects name FIN; otherwise NONMONETARY. Where unsure, MONETARY is the stricter class. Every stub names a real blocker and a
  re-entry (`b04/design/holds_src.py`): stock source, lot branch C029, Master held contract, forward link Q-4, posting basis Q-2, evidence
  producer C/299, tender, provider B08, cash custody. `WRITER_NOT_BUILT` is used only where no ruling blocks the writer (7 commands). It
  says the writer is still to be written, and STATUS.md lists those as open work, not as held.
- **D-23 Slice moves.** The deps tool reads only the Master's `foreign_keys` format. With the `normalized_fk_design` format read as well,
  eight tables point to a table of a later slice. Each moves to the slice of its target (until stable): `fin.project_cost_line_basis` →
  S11, `inv.count_discrepancy` and `inv.count_adjustment_line` → S6, `inv.lot_receipt_origin`, `inv.serial_receipt_origin`,
  `inv.serial_supplier_return_link`, `inv.shipment_manifest_member` → S7, `pur.supplier_claim_disposition` → S12. So every FK points to a
  table that already exists.
- **D-24 Row invariants, NULL keys, Step 0 holds.**
  - Where the Master states a row-level invariant plainly, it becomes a named CHECK. S4: stock account exactly one owner; movement qty > 0,
    at least one endpoint, endpoints differ, not its own reversal; custody qty > 0 and release after receipt; reservation qty > 0;
    reservation events first-is-RESERVE, later-reduces, movement-only-on-CONSUME. Cross-row invariants (oversell, conservation) need a
    writer and are NOT_RUN.
  - Unique keys over nullable columns are `NULLS NOT DISTINCT` ("nullable keys normalized").
  - Every `variant_id` is NULL-only (C032) and every optional `lot_id` NULL-only (C029). Both keep the Master FK to their existing HELD
    target.
  - The T-05 preview runs with `session_replication_role = replica`, which turns off FK and history triggers but no CHECK, key or NOT
    NULL. So it proves the row checks, not the FKs; T-01 proves the FKs by definition and validation.
- **D-25 MC04 combined ruling 2026-12-11, Q-1..Q-4 applied** (`CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11`, §3; found on Drive
  at the S4 boundary). B04 stays NOT admitted (CONDITIONAL GO): every change below is storage shape, hold text and tests, not a writer.
  - Q-1(a) ACCEPT-MODIFIED: the two synthetic fixtures stay on the 061 terms. S1 F-10 adds the tests the ruling names: marker death, and
    a copied / restored database (simulated: the marker attested for another database oid, in a rolled-back transaction). In both cases
    the fixtures refuse and every synthetic row is invisible. A publish writes only its own row (no receipt, audit, occurrence or effect).
    The fixtures have no K-1 / K-5 row and no client EXECUTE. Wrong tenant / entity and direct insert were already F-06 / F-07.
  - Q-1(b): the native producers (a versioned support action DefineFiscalPeriod, provisional identifier; the CHART_OF_ACCOUNTS B04 FIN
    successor through C/301 → C/299 → POL → C/278 → C/231) are designed in `b04/design/Q1_FIN_GENESIS.md` and built at admission. No
    K-1 row is registered for DefineFiscalPeriod in the pre-build: the ruling wants the source-gap record first and "no public writer while
    unresolved". The HELD texts now name these routes. PublishFXRate stays HELD; no rate is fabricated.
  - Q-2 ACCEPT-MODIFIED: the journal shape is fixed before the first posting. `posting_route` is SUBLEDGER | MANUAL (NOT NULL).
    `posting_basis_request_id` is a typed same-tenant FK to `pol.action_request`, present exactly when MANUAL. `posting_basis_digest` is
    required on both routes (the ruling's canonical digest); the Master column stays nullable in type and the rule is a named CHECK. The
    subledger basis is the journal's own effect slot (occurrence, effect kind, slot; the 058 E14 contract), so no generic basis store.
    The source audit behind the new column: C/46 requires `posting_basis_id` and `fin.journal` had nowhere to keep it. PostJournal and
    ReverseJournal stay HELD (`POSTING_NOT_ADMITTED`). Every later slice that posts names the Q-2(i) private route in its reason. FK total
    +1 at 065 (0/703 after S1).
  - Q-3 ACCEPT-MODIFIED: `fin.journal_line.dimension_ref uuid`, `journal_line_dimension_ref_closed CHECK (dimension_ref IS NULL)`, no FK:
    a CLOSED_OPTIONAL_LINK for the dimension-free route only. A non-NULL value is refused (storage 23514; the HELD writer refuses 55000
    first). No later B04 table has a dimension column.
  - Q-4 ACCEPT: D-20 as built is the ruling. The ruling's 16 extract edges (§4 A3) match the specs exactly. The 12 required are NOT NULL,
    with no FK and the table HELD: fin.asset_effect_basis, fin.tax_posting, inv.fefo_exception, pay.payroll_payment (x2),
    pay.refund_case remedy, pay.tender_allocation, pur.grower_delivery, pur.purchase_advance_case, pur.trade_shipment,
    tre.liquidity_projection, tre.restricted_fund. The 4 optional are NULL-only, with no FK: inv.quality_inspection.asset_id,
    pay.payment_attempt.connection_ref, pay.refund_case.return_id, tre.funding_plan.forecast_ref.
- **D-26 Held contracts get no route (ruling §4 A5).** CloseRecall, ExtendRecallScope, RecordRecallDisposition (S6) and
  RecognizeSupplierCreditNote (S7) are Master held contracts under 07E35R DENY_NO_BUILD. For them the generator writes no stub, no
  K-1 row and no grant, only a comment in the migration. The suite (T-03) proves there is no function of that name in any schema, no K-1
  row and no K-5 row. DefineConsolidationPerimeter is a base command, so it keeps a HELD stub (WF-GROUP / DEF-B02-01).
- **D-27 Forward edges beyond the 16.** Reading the Master's second FK format (`normalized_fk_design`) gives more cross-package edges
  than the gate's pinned extract, for example job.* for tre.commitment_purchase_basis, com.delivery_line, com.check_allocation_slice,
  com.guest_check, agr.marketing_*, ast.asset_retirement, com.return_line_custody_link. They follow the ruling's default rule ("hold
  required and close optional NULL-only"), exactly as the 16. Each is listed per table in `b04/design/S*.json`
  (`forward_required`, `closed_links`), so the Lead's disposition report can map every one to its gate key.
- **D-28 "Writer not built" is "B04 not admitted".** Seven commands have no specific blocker: RecordPurchaseRequest, PublishRFQ,
  AuthorizePurchase (S7) and PublishBudget, ReserveHeadroom, ReleaseCommitment, PublishCreditPolicy (S11). The ruling (§0 CONDITIONAL GO,
  no B04 product admission; §6 writers per slice only after admission; §4 A5 "no route/grant for unadmitted branch") makes their hold
  B04's own non-admission, not a gap in the pre-build. Their stubs now say `B04_NOT_ADMITTED` and name B04 admission as the re-entry. The
  pre-build does not write them: a writer would need its table's physical hold lifted, which is product admission.
- **D-29 B02 K-3 text check: a HELD message does not name a configuration-engine schema with its dot.** The first S11 full run
  failed in `tests/b02-configuration-engine-postgres.mjs` H09 (P 52 pass / 1 fail). H09 is B02's K-3 proxy. It scans every function's
  text for the 055 G objects, including `\msim\.`, and the ApproveFundingPlan stub's HELD message named its B07 forward target as
  `sim.forecast_version`. The Master puts B07's `forecast_version` in schema `sim`, which 055 already created for the configuration
  engine. The function only raises, but its text matched. B02's shared test is not loosened. Instead `holds_src.py` names a target in a
  schema B02 owns as a G schema (`G_SCHEMAS = {'sim'}`) without the dot: "requires forecast_version in schema sim owned by B07". Only
  that one message changes (holds.json, S11.json, 075). `tests/lib-b04-storage.mjs` T-02 now runs the same pattern over every slice
  stub, so a later slice cannot reintroduce it. It was red on the old 075 and is green on the new one, and H09 passes again (P 53 / 0).
  For the Lead's packet: when B07 builds `sim.forecast_version` and its writer, that writer will touch a `sim.` object, which B02's
  K-3 rule counts as a G object. B07 will need either a K-3 handover for `sim` or a different schema.
- **D-32 Sync on `565850d` and renumbering to 067-078 (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211, step 1).** The canonical branch now
  holds the B03 held work at 065 (HW1) and 066 (HW2), so B04's provisional numbers move up by two: S1 067 ... S12 078, which is the
  numbering the Lead's request (Drive, 2026-12-11) names. The merge is one way (canonical wins for every non-B04 file). S1-S3 are
  hand-written and changed only in their numbers; S4-S12 are regenerated by `gen_storage.py` with the new number and are otherwise
  byte-identical (checked line by line with the number normalised). The shared-file patches are regenerated on `565850d`; the FK pins
  move by +5 (HW1) everywhere: S1 `0/684 -> 0/708` ... S12 `0/1266 -> 0/1378`. The B04 block in tests/postgres.py goes after the B03
  loop's `_cases` assertion (the first try put it inside the loop, which made the receipt's B03 key set incomplete; `validate` caught it).
- **D-30 Writers on synthetic data (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211, step 2).** A B04 command whose only hold was
  `B04_NOT_ADMITTED` (D-28), or whose route MC04 has already ruled, now gets a real writer. It runs on DEMO / synthetic data only and is
  still not admitted. Mechanism, kept in the generator so every slice stays reproducible: an optional `b04/design/writers/<slice>.json`
  names the built commands (work class, produced tables, rationale) and `writers/<slice>.sql` holds the hand-written writer SQL, which
  `gen_storage.py` appends to the slice migration. For a produced table, the generator emits no `<t>_unadmitted` CHECK; instead it adds
  the producer guard trigger `guard_b04_producer` (55000 unless `current_user = 'c10_definer'`, i.e. the SECURITY DEFINER writer), INSERT for
  c10_definer only and one `c10_definer_insert` policy. A built command gets no stub; its K-1 row says SUPPORTED and it gets its K-5
  `sas.action_work_class` row. Every other slice regenerates byte-identical (`"built": {}` in its spec). `tests/lib-b04-storage.mjs`
  checks both shapes (T-01..T-05); the writers' behaviour is the slice suite's own W-cases.
- **D-31 S11 budget and credit-policy choices.** (1) A budget is kept in its legal entity's base currency (23514
  `currency_not_entity_base`); a budget in another currency would need an exchange-rate source, which is a B04 FX question, not this
  writer's. (2) Both writers are MONETARY: the effect basis is an independently reviewed 041 effect-approval request whose amount, currency
  and digest equal the writer's own server-derived values (056 `api._enforce_native_effect`; MC04 Q-E2). The digest binds the exact
  revision (version), so one approval publishes exactly one version. (3) A budget revision is the next version of its (entity, period,
  purpose) key; it may not go below the key's open commitments (Master "preserve commitments on revision"). (4) A party's credit policies
  at one scope form a timeline: each version starts after the earlier ones, is never back-dated beyond the 5 s tolerance, and
  `valid_to > valid_from`. No business value is invented: amounts, currencies (XTS / XTU) and dates in the suite are synthetic.
- **D-33 TRE_COMMITMENT admitted for its owning TRE writers (ReserveHeadroom, ReleaseCommitment).** The Master requires an E16
  TRE_COMMITMENT effect slot for every successful reservation and release, and a COMMITTED receipt with "exact effect refs". Three
  shared contracts are touched, each by its already-ruled route, in migration 077:
  (a) `ops.guard_b03_effect_insert` (058) is replaced so that c10_definer may insert a `TRE_COMMITMENT` / `TRE` slot and its
  `TRE_COMMITMENT` binding. Every other kind, every other role and `ops.configuration_consumption_effect` stay HELD with the same 058
  message. Route: MC04 combined ruling 2026-12-11 A2 (the B03 effect guards stay until the owner and the effect basis exist, with an
  explicit K-3 from 058). K-3: `may_replace["B04-S11"] = ["ops.guard_b03_effect_insert"]` (governance patch).
  (b) `effect_binding_unadmitted_commitment_event_id` is dropped and `effect_binding.commitment_event_id` gets its exact same-tenant FK to
  `tre.commitment_event`, plus a unique index (one binding per event). Route: MC04 C1 / the 058 comment: the owning package drops only its
  own NULL-only CHECK and adds the exact native FK. The 14 other typed targets stay NULL-only. +1 FK at 077 (86 -> 87; total 0/1379).
  (c) `b01_receipt_evidence` (006/025/052) gets one more typed branch, `CR-B04-NATIVE-EFFECT/v1`: a COMMITTED receipt with
  `request_ref` NULL, `committed_at`, an occurrence and 1..1000 effect refs. Trigger `ops.require_native_effect_receipt` binds those refs to
  exactly the committed effect slots of the receipt's own occurrence (each once, as `{"kind":"ops.committed_effect_slot","id"}`). The
  three existing branches are byte-identical; an untyped COMMITTED receipt is still refused. This is a receipt-contract change owned by
  B01/B02, so the bundled MC04 prompt asks MC04 to confirm it (or name another receipt form).
  Writer choices: reservations need an approval like the other MONETARY writers. The Master request has no review field, so the writer
  finds the APPROVED request whose digest equals `tre.reserve_headroom_digest` of this request, and 056 enforces it once. A reservation
  amount is > 0 with at most 6 fraction digits (the 056 effect-basis format). It needs the current ACTIVE version of its budget key in an
  OPEN period. Headroom = approved amount - open commitments of the key, recomputed under the same budget-key lock PublishBudget takes.
  A restricted fund cannot exist yet (B07 agreement version, Q-4); if one did, the writer would be HELD rather than ignore it.
  `purpose_ref` resolves to a budget envelope or a purchase request of the same entity; other kinds belong to later packages and are HELD.
  There is one commitment per (entity, purpose). `tre.spend_commitment` is append-only, so its header keeps `RESERVED`; the current state
  is the latest `commitment_event` (`tre.commitment_remaining`). Release releases the whole remaining amount once. CONSUME (actual spend)
  is HELD before authority: verified actual-spend receipts and `fin.project_cost_line_basis` come from FIN/PAY writers that are not
  admitted (Q-2). EXPIRE has no command (it would be a live schedule, R6).
  Shared-test patch: `tests/b03-s1-postgres.mjs` S1-03 expected 15 NULL-only CHECKs. The patch expects 14 plus the commitment_event FK and
  still proves that every other target is NULL-only with triggers off. B03's own file is delivered as a handoff patch only.
- **D-34 S7 procurement commands: exact blockers instead of B04_NOT_ADMITTED (CR-OWNER-SYNTHETIC-COMPLETE-20261211).** The Owner asked
  for a synthetic writer for every command whose only hold was "B04 not admitted". The three S7 commands in that group were checked
  against the Master request and storage, and none can be written without an invented value or a missing parent:
  (a) RecordPurchaseRequest: `demand_ref` is required, and its four Master kinds (`rpt.demand_proposal` B07, `com.customer_order` B05,
  `mfg.work_order` B05, `job.project` B06) are later-package tables that are not built (Q-4). The request's `lines`, `needed_at` and
  `reason` have no column in `pur.purchase_request` and there is no purchase request line table, so a writer would drop them silently.
  Code `DEMAND_SOURCE_HELD`; re-entry: the owning package of a demand kind, plus an MC04 / Lane C Master correction for line storage.
  (b) PublishRFQ: needs an existing purchase request, whose only producer is (a). Code `PURCHASE_REQUEST_SOURCE_HELD`.
  (c) AuthorizePurchase: `pur.purchase_order.entity_id` and `pur.purchase_line.description` are NOT NULL, and the Master request has no
  entity, no purchase request and no description (the supplier is a tenant-wide party). `service_ref` and `project_spend_basis` point to
  B06. Code `MASTER_CONTRACT_GAP`; re-entry: an MC04 / Lane C correction naming both sources. None of the three is REAL-ONLY (R1-R7).
  Mechanics: new categories DEMAND, PRSRC, POGAP in `b04/design/holds_src.py`. `holds.json` was patched for exactly these three commands
  and the S7 HELD comment from a holds_src.py run (a fresh run on today's repository sees the B04 tables as created and would empty the
  slices). 073 is regenerated: only the three HELD messages and the S7 table comments change; FK, K-1 and K-5 are unchanged, so no
  shared-file patch is needed.
- **D-35 MC04 final ruling applied (`CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11`, Drive id
  1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI, MC04-FINAL-B03EXIT-B04-20261211).** It adopts CR-OWNER-SYNTHETIC-COMPLETE-20261211:
  every B04 command is BUILD-NOW as software (§6); only OA-R1..R7 parts and the 20 required B05-B07 parent edges stay held; B04
  conditional admission is authorized as ADMITTED_SYNTHETIC by the Lead (§4). This branch stays a build thread: it prepares isolated work
  and handoff patches, no merge or deploy (§10). Report-4 questions against the ruling:
  1. Posting route: BUILD-NOW in S1 (§6 S1). DefineFiscalPeriod stays the native support action; its exact storage contract is for the
     build thread to propose and the Lead to close (§1: "Lane C/build thread proposes exact selected contract"). CHART_OF_ACCOUNTS is a
     separate typed family, not an E-2 sixth (the 065 whitelist already holds `account_definition_ref`, which is the Master's own C/231
     field). Two posting routes only: the private `_post_native_journal` for owning subledgers, and manual PostJournal bound to an approved
     `pol.action_request` digest; server-derived gross basis, balanced, atomic slot/binding/receipt/audit, reversal once. R1 accountant:
     SYNTHETIC_ACCEPTANCE labelled NOT QUALIFIED / NOT OPERATIONAL (E-4, §1). Answered.
  2. C/299: the RULE_DEFINITION pair is recovered by B03 S1-E1C/TR-A (E-3, E3-10). FX, count, close, supplier quote / qualification /
     receipt / credit, bank statement / instrument / custody evidence each get a narrow versioned typed pair at their first own consumer
     (B04). FX: explicit synthetic rate (1 for same-currency DEMO, a non-trivial synthetic test ratio), never a real rate. Answered.
  3. Lots: TR-01..08 are not PASS. The former global block moves to the affected writer: no lot / expiry / tracking-dependent writer is
     active, even in DEMO, until the relevant TR proof (TR-D) passes. Untracked, explicitly eligible paths proceed (§3). Answered.
  4. Held contracts: BUILD-NOW as versioned synthetic successors with independent review; the 07E35R DENY_NO_BUILD versions stay denied
     (§6, 13 held contracts). DefineConsolidationPerimeter waits for DEF-B02-01 ChangeGroup in the B02 catch-up. Answered.
  5. S7 gaps (D-34): not named (the ruling read the NOTES at 97ec5f3, before D-34). The general rule applies: no permanent
     missing-source block; the build thread proposes the exact corrected contract, the Lead closes; later-package parents are ordering.
     The corrected contracts are proposed in the S7 writer slice. Partly open (exact field choice).
  6. D-33 receipt branch / 058 guard K-3 / commitment_event FK: consistent with "all native effect K3 and actual FK" (§5, FE068) and
     "preserve native receipt contract" (E-3); the typed receipt branch itself is not named. Open (confirm in the final bundle).
  7. D-27: answered by §6 (31 edges: 20 required HELD, 11 optional NULL-only; the existing edge map is authoritative). D-29 (B07
     `forecast_version` in schema `sim` vs the B02 G-object rule): not named. Open.
  Native FIN masters stay bound to the 061 live synthetic marker: that is the local CI form of the §8 DEMO marker (fail closed when
  absent); the hosted DEMO-ENV-r1 registry is the Lead's design.
- **D-36 S1-W1: native DefineFiscalPeriod and PublishChartOfAccounts (MC04 final verification 2026-12-11 §6 S1, BUILD-NOW, DEMO only).**
  Technical choices made in migration 067 (slice B04-S1); each stays behind the live synthetic marker (fail closed when absent):
  1. CHART_OF_ACCOUNTS is a typed RULE_DEFINITION family under the Master's own C/231 field name, family key `account_definition_ref`
     (already in the 013/065 allowlists), schema `b04.chart_of_accounts.r1`. Document: exact keys `schema_version`, `chart_key`,
     `scope_id`, `accounts` (1..500); an account has exactly `account_code`, `account_kind`, `currency` (NULL or ISO-style AAA) and
     `parent_code` (NULL or an earlier code of the same kind, so no cycle). The five kinds ASSET, LIABILITY, EQUITY, INCOME, EXPENSE are a
     technical classification, not a business value. `fin.chart_definition_violation` names the first fault.
  2. The chart definition uses the B02/HW1 definition chain unchanged in shape: C/301 RULE_DEFINITION intent, the evidence pair, C/278
     `api.request_method_definition`, independent review on an ordinary (never genesis) route with the
     policy quorum, C/278 register `api.register_method_definition`, requester only, approval consumed once.
     The C/299 pair stays a synthetic fixture (owner B03 S1-E1C/TR-A, E-3). No new overload of the two K-5 handler names is created (the
     B02 capability suite pins their count; a first try with 10- and 7-argument overloads failed it in the full run): the 065 typed
     overloads keep their signatures, owner and grants and their body, and gain one delegation at the top for `account_definition_ref` to
     the private SECURITY INVOKER producers `fin._request_chart_definition` / `fin._register_chart_definition` (definer-only EXECUTE). The
     request must name schema `b04.chart_of_accounts.r1` and the artifact's own content hash; registration takes no `effective_to`.
     K-3: slice B04-S1 replaces `api.open_evidence_intent`, `pol.require_native_request`, `pol.require_native_definition` and the two 065
     overloads by handover HW1 -> B04-S1 (`b04/handoff/S1/governance-k3.patch`). The HW1 suite's "unlisted family" probe moves from `account_definition_ref` to
     `rate_rule_id`, which stays unadmitted (`b03-hw1-test.patch`); so does the B03 S1 suite's S1-07 "other family" case
     (`b03-s1-test.patch`).
  3. Both writers adopt an approved typed request through B02 `api._adopt_request` (C/5 request, C/7 reviews): `review_id` is the final
     APPROVE review of that request, the effect digest is the hash of the command request without `review_id`, and the adopter is the
     requester. A spent approval is refused first (23505 `request_already_adopted`), before any domain check. Idempotency is the
     COMMITTED receipt of the action key (no support table, so no storage-sources change); a replay re-checks authority and returns the
     prior result.
  4. DefineFiscalPeriod writes an OPEN period (no revision column is added to `fin.fiscal_period`); overlap 23P01, unknown entity 23503.
  5. PublishChartOfAccounts: `revision` must equal the number of plans already published for the entity (0 first); a revision only adds
     codes; an existing code with another kind or currency is refused (`chart_revision_changes_account`). The plan is PUBLISHED with
     `review_id` = the registered definition; `fin.account_plan.occurrence_id` stays NULL (the receipt and audit carry the trace).
     Direct inserts into `fin.account_plan` are refused by a producer guard.
  6. K-1: PublishChartOfAccounts SUPPORTED; new row DefineFiscalPeriod NONMONETARY SUPPORTED; K-5 MANDATORY for both writers.
  Open for the Lead / MC04: the exact selected contract of DefineFiscalPeriod (MC04 final §1 leaves it to the build thread to propose).

- **D-37 · G-FIN-01 / B04-000R · CODEX_LOCAL** at base `084f5b28b7df44ced1f56ea8618dd3f3acb0d8c2`.
  FROM_MASTER 067 D-36, 050/051 scope chain and 052 adoption. MC04_CORRECTION
  provisional 079 retains review authority and proves the exact current ENTITY
  leaf for DefineFiscalPeriod, including replay. A root request needs independent
  current leaf authority (R-08 OFF). The synthetic fixture grants only test
  principals at the named scope. No production grant, chart or receipt change.
  See reports/STATUS.md and reports/G-FIN-01 for the complete command record.
  Native S1 red on 078, green on 079, S11 and restores, authority/adoption,
  K-3, npm run typecheck and npm test passed. S1-W2 HELD, next B04-D33-TRE.

- **D-38 · G-FIN-01 / B04-D33-TRE · CODEX_LOCAL**. Lane base
  `084f5b28b7df44ced1f56ea8618dd3f3acb0d8c2`, stage base
  `822c548ecd737bd7c700fe917680e1922f0d175e`. FROM_MASTER 058 reciprocal
  binding, 077 ISSUE/RELEASE and CR-B04-NATIVE-EFFECT/v1. MC04_CORRECTION
  provisional 080 preserves receipt branches and immediate proof, adds
  native-only uniqueness and immutability and serializes three deferred
  checks by tenant and occurrence. Match the receipt, occurrence, exact
  slots, typed immutable events and approved ISSUE basis. Recompute ISSUE
  with trim_scale and RELEASE with eight-place remaining. Use the actual
  event ordinal on new RELEASE slots. Old data remains unchanged.
  See handoff/G-FIN-01/NOTES.md and reports/STATUS.md for the checks and
  reports/G-FIN-01/ for exact commands and outcomes. S11 exited 1 before
  each fix and 0 after. Native regression, ownership, restore, npm run
  typecheck and npm test passed. Next is MC04 lane review. S1-W2 and full
  FIN/TRE combined acceptance remain HELD pending the next released spec.

- **D-39 · G-FIN-01 / B04-000R-R1 · CODEX_LOCAL**. MC04 review of PR #65
  at `a9de6936d515a17f53c9e8251cbf4443299889c2`. FROM_MASTER D-36, 051
  scoped authority and 052 reviewed adoption. MC04_CORRECTION provisional
  081 checks wall-clock validity on the same entity chain and membership
  and re-proves both reviewed and exact ENTITY authority. Check on replay,
  after period locks before disclosing overlap, and after adoption just
  before INSERT. Let 42501 unwind adoption, including its receipt, request
  transition, consumption, occurrence and audit. See reports/STATUS.md and
  reports/G-FIN-01/expiry*.log for fail-first and passing results. No change
  to 001–080, D33, stored hashes or holds. Next is MC04 review of PR #65.

- **D-40 · G-FIN-02 / B04-S7-MD1 · CODEX_LOCAL**. Base
  `d30288c571bee39fe4e697f3767b333371462ce9`. FROM_MASTER 073 held
  purchase request, 038/042 lifecycle, 050/051 authority, 058 lineage
  and 061/062 unit and item. MC04_CORRECTION MC04-PUR-DEMAND-r1
  permits only the synthetic nonmonetary successor at provisional 082.
  Bind one manual demand to the current SITE decision and a single
  RECORDED receipt. Enforce an immutable header and complete ordered
  lines in the registered GOODS base unit. Re-prove authority after
  waits and at commit. Replay uses the original need time and digest.
  See [STATUS](reports/STATUS.md) and [evidence](reports/G-FIN-02/)
  for exact commands and failures before fixes. Final local runs exited
  0 with 215 B03/B04 passes, 15 prior deferrals, 1,394 validated FKs,
  132 gate tests, four runner tests, typecheck and 101 npm tests.
  C203, future sources, economic operations, S1-W2 and R1–R7 stay held.
  [Handoff](handoff/G-FIN-02/NOTES.md) gives re-entry and patch order.
  Next is MC04 CHECK before any workspace merge. Lead owns canonical.

- **D-40 follow-up · MC04-FIN02-R01 · CODEX_LOCAL**. [PR #66 review](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/66#pullrequestreview-6316208124)
  of `515f2a50a912763715defb6e8f6fe488701db9f7`. FROM_MASTER D-33 and 077
  admit a visible purchase request of the budget's tenant and entity as a
  purpose. MC04_CORRECTION adds the missing S7MD/S11 regression. The 082
  receipt remains non-economic. Reservation requires its own Treasury
  actor authority, exact independent approvals and typed ISSUE. See the
  [handoff](handoff/G-FIN-02/NOTES.md) for the observed 077 historical
  replay when the marker is inactive. Refer that consumer question to
  MC04/Lead. No change to 001–082, D33, grants outside fixtures or holds.
  [STATUS](reports/STATUS.md) records the checks. Next is MC04 CHECK on
  the same PR.

- **D-41 · G-FIN-03 / FIN03-P and FIN03-A · CODEX_LOCAL**. Start
  `02eb24c291632ae66c70564883e0e4d9251cc92f`. Reconstruct only the
  [accepted FIN inputs](handoff/G-FIN-03/NOTES.md) with the original
  runner. Canonical 067–083 already belong to UI/TR. Lead must reconcile
  overlapping numbers, K-3, owners and shared gates. The [supplier
  proposals](design/mc04/FIN03-A.md) retain C133 MONETARY, C134
  NONMONETARY and every native refusal. A direct C299 contract and exact
  independent approval mapping are missing. Require the selected source
  and nonauthor review before re-entry. See [STATUS](reports/STATUS.md)
  for actual checks, the B02 race observation and unpatched baseline.

- **D-42 · G-FIN-03 · PR80 R1 · MC04_CORRECTION**. From
  `107a2a62ff0c188abd17cc13928286cbc8ccba8c`, keep the signed expiry
  independent of the submitted quote and pin both proposed field lists.
  Replace those pins only with an independently accepted contract.
  The detached C46 fixture checks the full ordered set at deferred commit.
  SQL aggregates can otherwise ignore unknown membership or amounts.
  Keep the original 1,000-line ceiling and R1-A two-line minimum. No shared
  trigger, migration or grant changed. [Tests and holds](reports/STATUS.md).
