// B04 pre-build slice S5 (migration 071, provisional): INV transfer, issue, bin move, count as HELD storage (receipt key b04_s5_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S5.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s5-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S5','b04_s5_postgres',{notRun:[['T-06',"Dispatch / confirm receipt conservation in transit, issue and bin move quantity conservation, count snapshot vs on-hand and approved adjustment need stock, which no admitted producer can create.",
  ["the first admitted stock movement producer (INV_MOVEMENT K-3 handover on 058)", "an admitted count evidence kind (C/299)"]]]});
