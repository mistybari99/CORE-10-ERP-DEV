// B04 pre-build slice S10 (migration 076, provisional): FIN costing and period allocation as HELD storage (receipt key b04_s10_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S10.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s10-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S10','b04_s10_postgres',{notRun:[['T-06',"Cost layers, cost allocation, landed cost and period allocation post through the journal, whose posting basis is not ruled.",
  ["B04 admission: the Q-2(i) native journal route (MC04 combined ruling 2026-12-11)", "C039 costing method deltas", "B07 trade shipment for landed cost (Q-4)"]]]});
