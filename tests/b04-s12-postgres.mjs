// B04 pre-build slice S12 (migration 078, provisional): FIN consolidation, assets, tax, certified sources, supplier claims as HELD storage (receipt key b04_s12_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S12.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s12-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S12','b04_s12_postgres',{notRun:[['T-06',"Consolidated close, intercompany match, asset book and effects, tax posting and certified source lines need WF-GROUP, B06 assets, B07 tax rules and the posting basis.",
  ["MC04 WF-GROUP / DEF-B02-01 ruling", "B06 assets and B07 tax rule version (MC04 combined ruling 2026-12-11 Q-4)", "B04 admission: the Q-2(i) native journal route (MC04 combined ruling 2026-12-11)"]]]});
