// B04 pre-build slice S8 (migration 074, provisional): PAY tenders, cash shift, clearing as HELD storage (receipt key b04_s8_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S8.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s8-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S8','b04_s8_postgres',{notRun:[['T-06',"G6 manual bank payment without a gateway, unknown-is-not-failure, cash shift expected vs counted variance, diversion resolution need the tender writers, which post FIN effects (Q-2), and verified captures need B08.",
  ["the Q-2(i) native journal route with the PAY_TENDER effect kind K-3 handover on 058", "B08 provider connection for verified capture"]]]});
