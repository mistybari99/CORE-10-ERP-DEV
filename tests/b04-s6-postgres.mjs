// B04 pre-build slice S6 (migration 072, provisional): INV serial, pack, quality, recall as HELD storage (receipt key b04_s6_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S6.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s6-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S6','b04_s6_postgres',{notRun:[['T-06',"Serial custody, pack conversion conservation, quality hold eligibility, recall trace and disposition need lots and stock; the lot branch is HELD (C029) and the recall contracts are Master held contracts.",
  ["TR-01..TR-08 technical PASS and B04 admission for lots (MC04 combined ruling 2026-12-11 §5, C029)", "the exact admission of the recall held contracts (CloseRecall, ExtendRecallScope, RecordRecallDisposition get no route until then, A5; C043)", "the first admitted stock movement producer"]]]});
