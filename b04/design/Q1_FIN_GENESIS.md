# Q-1(b): native producers for fiscal periods and accounts (design and hold contract)

Source: MC04 combined ruling 2026-12-11, `CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11`, §3 Q-1 (ACCEPT-MODIFIED).
Status: **design and hold contract only.** Nothing here is built in the pre-build. Per the ruling, the native producers are integrated in
the admitted S1, after B04 admission. Until then, no public writer exists for `fin.fiscal_period` or `fin.account`. Only the two private
synthetic fixtures write them, under a live synthetic marker (Q-1(a), tested in `tests/b04-s1-postgres.mjs` F-05, F-06 and F-10).

## 1. Source-gap record

| Item | Master R02 | Gap |
|---|---|---|
| `fin.fiscal_period` | A table of the R02 FIN table design (01_TABLE_DESIGN_CANDIDATE). No R02 command writes it. | No producer. ClosePeriod and ReopenPeriod change the state of an existing period, but neither creates one (the ruling says they are not genesis). |
| `fin.account` | Written only through C/231 PublishChartOfAccounts, which takes `account_definition_ref` → `pol.registered_definition`. | No CHART_OF_ACCOUNTS definition family exists. The E-2 whitelist has five families, and none is a chart. |
| `fin.fx_rate_version` | C/154 PublishFXRate needs a qualified FX source `ops.evidence_artifact`. | Its producer, C/299 RegisterEvidenceArtifact, is HELD in 058. |

## 2. DefineFiscalPeriod: versioned support action (identifier provisional)

The ruling says "use the exact source equivalent if found". A search of the R02 command design for any command that writes
`fin.fiscal_period` found none, so the identifier stays provisional.

- **Registration.** A support action (K-1 kind NONMONETARY) with its own handler and migration. It needs this source-gap record and a
  versioned request and result. The Lead registers it at admission, never in the pre-build.
- **Request.** `entity_id`, `starts_on`, `ends_on`, `revision`, `review_id`, `effective_from`. The request is typed: an exact entity, and
  dates that are finite and inclusive. No calendar, year start or period length is assumed. The definer supplies every period, and
  nothing is guessed.
- **Rules.**
  - The tenant and the legal entity are ACTIVE.
  - The scope is the current scope, with explicit review.
  - No overlap per entity (the exclusion constraint already in 065).
  - `starts_on <= ends_on`.
  - An immutable revision with append-only history. A change is a new revision, never an update.
  - Idempotency key with a changed-payload conflict.
  - The receipt and the audit are written in the same transaction.
- **Tests at admission:**
  - current scope, wrong entity, wrong tenant;
  - overlap, touching ends, inverted dates;
  - review expired, self-review, replay, changed payload;
  - injected rollback;
  - pg_dump restore equivalence.

## 3. CHART_OF_ACCOUNTS: separate B04 FIN successor, not a sixth E-2 family

- **Chain.** C/301 RULE_DEFINITION intent → C/299 exact existing pair (the RULE_DEFINITION pair only, recovered as in ruling §5.3) → POL
  native request and review (/11 or /13) → C/278 versioned `pol.registered_definition` of kind CHART_OF_ACCOUNTS → C/231
  PublishChartOfAccounts. The earlier POL owners hand over through K-3. There is no competing publisher and no generic family.
- **Definition body** (typed and versioned): chart and plan identity, account code, account type, currency, parent, allowed usage, and
  validity interval.
  - It refuses a cycle in the parent graph, a duplicate code per entity, and an unknown type or currency.
  - It has no unqualified FX rate and no "synthetic real account".
- **Publisher.** C/231 checks that the definition is approved, registered, current, in scope, and not expired. It then publishes one
  immutable chart and its account set atomically, with receipt and audit (`fin.account_plan` plus `fin.account` rows).
- **Before any posting.** An actual fiscal period version and an actual chart version, and an independent accountant review (C025, C045).
- **Tests at admission:**
  - unknown family, wrong schema or handler, altered bytes;
  - expiry, wrong scope or tenant;
  - stale, revoked or self review; incomplete quorum;
  - consumed approval; concurrent overlap;
  - direct helper or SQL path refused;
  - replay, rollback, restore.

## 4. PublishFXRate

PublishFXRate stays HELD until an exact qualified FX evidence pair, source and version exist. No rate is fabricated
(`FX_SOURCE_EVIDENCE_NOT_ADMITTED`).

## 5. What the pre-build holds, as tested

| Path | Refusal | Test |
|---|---|---|
| PublishChartOfAccounts | 55000 `ACCOUNT_DEFINITION_FAMILY_NOT_ADMITTED` | S1 F-04 |
| PublishFXRate | 55000 `FX_SOURCE_EVIDENCE_NOT_ADMITTED` | S1 F-04 |
| Period or account genesis without a live marker | 55000 `*_GENESIS_NOT_ADMITTED` (names DefineFiscalPeriod or PublishChartOfAccounts as the native route) | S1 F-05, F-10 |
| Direct insert by the owner | 55000 `*_PRODUCER_ONLY` | S1 F-07 |
| Synthetic fixture under a dead or copied marker | 55000, rows invisible | S1 F-10 |
