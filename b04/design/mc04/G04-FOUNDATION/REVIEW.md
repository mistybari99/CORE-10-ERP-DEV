# G04 FOUNDATION · PublishChartOfAccounts

**CODEX_LOCAL · isolated PostgreSQL 17.12 · independent review pending**

- W1 claim `CODEX-label-unknown-0008-g-fin-03` on `codex/g04-foundation`. Edits cease with this hand-back.
- [Lane GOAL](../GOAL.md) G04 FOUNDATION at `6e17799c21d8f666de0a49dcbb9551e436e1e3ae`.
- [Code and evidence](https://github.com/mistybari99/CORE-10-ERP-DEV/commit/20c8daea8651e1a4f7ba6e715000251af9c5d4aa) `20c8daea8651e1a4f7ba6e715000251af9c5d4aa`.
- [Git blob pins](inputs.sha1) cover migrations 001–102, S1, HW3–6, TR-001 and both B03/B04 harnesses at `92184ad294076a41c8a053e1d802e46a0ed7cd37`. Only disposable copies ran.
- [R02 hashes and assignments](source.log) include C231 0.4-semantic-audit-candidate, /27 review target, 07E36R, UX and S05C-0321. The source maps 32 test types and all 25 DoD clauses. Broader package and UX acceptance remain open.

## Failure and change

[Six failures before the fix](baseline.log) include a stale revision disclosure, adoption, blocked plan and account inserts, receipt replay and a review window expiring during insertion. The same PostgreSQL backend was observed waiting before and after each deadline. In four cases the old writer consumed approval and published four accounts after expiry.

The [forward replacement](forward.patch) for the existing 084 writer rechecks [authority](guard.sql) after the key and chart locks, around 052 adoption, after the plan insert and after audit. Current root membership, grants and the synthetic marker are mandatory on replay. A fresh publication additionally requires a current entity and chart definition and a live approval window. Any refusal rolls back the whole statement. These checks cover waits within the command. They do not extend to a client holding an already completed statement open before COMMIT.

Preserve the [Q06 root-only request rule](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/81) and the Q07 F-11 non-root tripwire. The separate DefineFiscalPeriod entity rule remains unchanged. No chart publication grants manual posting eligibility. No change to historical SQL, TR definitions, public signature, owner, grants or shared test files.

## Tests

| Evidence | Observed |
| --- | --- |
| [Native S1](native.log) and [final run including Q08 Books](books.log) | 15 original and six new cases passed. F-09 remains NOT_RUN pending journal admission. |
| [Wait and retry tests](expiry.mjs) | Zero durable changes on refusal. Approved request preserved or original adoption unchanged. Renewed authority returned one plan, four accounts and the original receipt on replay. Books returned the same version and refused reads after revocation. |
| [Tracking](tr.log) | 57 passes across HW3–6 and TR-001 including the restored-copy denial. MC04-TR001-04-positive remains NOT_RUN pending qualified BUSINESS/SITE policy publication. |
| Restore | S1 and TR-001 matched ACLs, RLS, definitions, history and 1,381 validated foreign keys. The copied marker was inert. Direct restricted writes failed. |
| [Lane tests](node.log) | Typecheck, 101 Node tests and four runner tests passed. |

All original case IDs and statuses match the [pinned receipt](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/92184ad294076a41c8a053e1d802e46a0ed7cd37/tests/fixtures/b02_receipt_valid.json). The two S1 runs count once. The Books checks use the SQL API. No browser, hosted DEMO or deployment was involved.

## Reproduction and custody

From this branch use the existing rootless PG and Node setup. Supply a read-only source directory `../q08` with the listed migration files 067–102 and eight test files from the pinned revision. The [runner](run.py) checks those files and the lane's common 001–066 prefix. Baseline is expected to exit 1.

```sh
python3 -B b04/design/mc04/G04-FOUNDATION/run.py ../q08 baseline
python3 -B b04/design/mc04/G04-FOUNDATION/run.py ../q08 candidate
python3 -B b04/design/mc04/G04-FOUNDATION/run.py ../q08 tr
python3 -B b04/design/mc04/G04-FOUNDATION/run.py ../q08 emit | sha256sum
```

Both native suites used SQL SHA-256 `ac4837812f764a50a8eb1843a108285b286ea27cc311a5d36a3ba0a121d42e62`. The last command renders the candidate without installation. Next is independent exact-head review. Lead owns forward numbering, K-3, full Docker/provider CI and any integration. Preserve the 085 union, historical receipts and the separate migration 103 work. No release or self-acceptance.
