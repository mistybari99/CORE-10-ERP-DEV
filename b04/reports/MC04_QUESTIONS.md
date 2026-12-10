# B04 pre-build — questions for MC04 (one bundle)

> **Ruled 2026-12-11** by `CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11` §3: Q-1 ACCEPT-MODIFIED, Q-2 ACCEPT-MODIFIED,
> Q-3 ACCEPT-MODIFIED, Q-4 ACCEPT. Applied as `b04/DECISIONS.md` D-25 (and D-26 for §4 A5). The text below is the original request.

Date: 2026-12-10. Branch `b04/workspace`. Standing Decision ID C10-OWNER-STANDING-2026-12-08-70361b8e188f. These are technical
questions only; none asks the Owner for a business decision. Each part stays HELD (refused before any write) until ruled, and the
rest of B04 continues. Already-registered items awaiting a ruling (C004, C025, C026, C037, C038, C039, C043, C044, C046 and the TR
chain) are not repeated here; READINESS_CHECK §5 lists them.

## Prompt to copy

> MC04, please rule on four technical questions from the B04 pre-build thread (branch `b04/workspace`, see
> `b04/reports/MC04_QUESTIONS.md` and `b04/reports/READINESS_CHECK.md`). Design ruling only; no admission, merge or migration
> number. No Owner question.
>
> **Q-1. Missing producers for `fin.fiscal_period` and `fin.account`.** No R02 command writes `fin.fiscal_period`. `fin.account` has
> no direct writer; PublishChartOfAccounts (C/231) takes an `account_definition_ref` (`pol.registered_definition`), and no
> chart-of-accounts family is in the E-2 whitelist. The journal, close and allocation all need both tables.
> (a) For the pre-build only, may the S1 suite use two isolated synthetic fixtures, `api._publish_synthetic_fiscal_period` and
> `api._publish_synthetic_account`, on the exact terms of your Q-2(c) ruling for `api._publish_synthetic_unit` (live synthetic marker,
> definer-only, no K-1/K-5 action, no receipt, rows labelled synthetic and not acceptance evidence)?
> (b) For the native producers, which route: a versioned support command for fiscal periods (for example `DefineFiscalPeriod`, FIN,
> registered support action) and a new CHART_OF_ACCOUNTS family through C/301 → C/299 → POL review → C/278 → native FIN publisher
> for accounts; or another route you name?
> *Recommended:* (a) yes, same Q-2(c) conditions and the same marker binding; (b) yes to both, each as a bounded successor delta,
> admitted with B04. Until (b) is admitted, PublishChartOfAccounts refuses 55000 and no non-synthetic period or account can exist.
>
> **Q-2. PostJournal `posting_basis_id` has no target.** The C/46 request requires `posting_basis_id` and `posting_basis_digest`;
> `fin.journal` stores only `posting_basis_digest`, and no table is named for the basis. The guard says the basis and approved
> source slot constrain server-derived accounts and amounts, and client lines are assertions only.
> *Recommended:* two routes, no generic one. (i) Subledger postings (stock, purchase, payment, open item) never call public
> PostJournal: the owning B04 writer calls the private posting engine in its own transaction, and the basis is its own typed native
> fact plus its committed effect slot (E14). (ii) A manual journal uses public PostJournal with `posting_basis_id` = an approved
> `pol.action_request` whose effect digest equals the server's canonical digest of the lines, through `api._enforce_native_effect`
> (C024 option c). No other basis kind. Until ruled, public PostJournal refuses 55000 POSTING_BASIS_NOT_RULED.
>
> **Q-3. Journal-line dimensions (C037).** C/46 lines carry an optional `dimension_ref` (uuid); `fin.journal_line` has no such
> column, and no dimension registry exists. C037 says the shape must be settled before the first posting.
> *Recommended:* add a nullable `dimension_ref` column to `fin.journal_line` now, as a closed optional link (`CHECK (dimension_ref IS
> NULL)`, no FK), so that the journal shape does not change after posting starts; the dimension registry and its FK open with the
> C037 ruling. Until then a request with `dimension_ref` refuses 55000.
>
> **Q-4. Required forward FK columns.** Your C1 rule makes a forward link CLOSED_OPTIONAL_LINK (NULL-only). Twelve of the 16 B04
> forward FK columns are required (NOT NULL) in R02, for example `pay.tender_allocation.order_id → com.customer_order` (B05) and
> `pur.trade_shipment.agreement_version_id → agr.agreement_version` (B07). NULL-only on a required column would relax the Master.
> *Recommended:* treat each such edge as HELD: build the table as storage with `CHECK (false)` and no FK, register no producer, and
> refuse its commands 55000 before any write; the target's package opens it with the exact FK. Do not relax the column to nullable.
> List: READINESS_CHECK §3 rows 1, 2, 3, 6, 7, 9, 10, 11, 12, 13, 15, 16.
>
> Please write the ruling in 10_AGENT_WORK_REPORTS as "CORE10_MC04_B04_prebuild_Q1_Q4_<date>".

## Why each is new

- Q-1: Q-2(c) was ruled for `mdm.unit` only. Extending it to FIN tables is a new scope; the native producer route is a Master gap
  (no command), not an existing register item.
- Q-2: The register has C025 (accounting design) and C024 (native basis) but no record names `posting_basis_id`.
- Q-3: C037 is registered; the specific choice of a NULL-only column now, versus waiting, is a new technical question because it
  changes the table shape before the first posting.
- Q-4: the C1 wording covers optional links; it does not say what to do when the Master column is required.
