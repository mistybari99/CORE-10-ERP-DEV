// B04 pre-build slice S9 (migration 073, provisional): PAY bank statement, settlement, refund, payroll payment as HELD storage (receipt key b04_s9_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S9.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s9-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S9','b04_s9_postgres',{notRun:[['T-06',"Statement import, bank and settlement matching, refunds and payroll payments need bank evidence (C/299 HELD), tenders (S8), and B05 / B06 targets (Q-4).",
  ["an admitted bank statement evidence kind (C/299)", "B04-S8 tender writers", "B05 return / order and B06 pay run targets (MC04 combined ruling 2026-12-11 Q-4)"]]]});
