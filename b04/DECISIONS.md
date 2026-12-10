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
