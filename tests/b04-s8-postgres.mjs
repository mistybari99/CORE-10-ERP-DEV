// B04 pre-build slice S8 (migration 074, provisional): PAY tenders, cash shift, clearing as HELD storage (receipt key b04_s8_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S8.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s8-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S8','b04_s8_postgres',{notRun:[['T-06',"G6 manual bank payment without a gateway, unknown-is-not-failure, cash shift expected vs counted variance, diversion resolution: a manual bank payment and a cashier's drawer are proven by their own suites (tests/b04-pay-bank-command-postgres.mjs, tests/b04-pay-cash-shift-postgres.mjs, tests/b04-pay-cash-command-postgres.mjs); customer cash and diversion resolution are HELD, and verified captures need B08.",
  ["RecordCashTender and ResolveDiversion (HELD at 074)", "B08 provider connection for verified capture"]]]});
