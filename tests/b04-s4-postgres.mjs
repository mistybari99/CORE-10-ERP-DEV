// B04 pre-build slice S4 (migration 070, provisional): INV stock core as HELD storage (receipt key b04_s4_postgres). Real PostgreSQL, SYNTHETIC
// data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S4.json, generated from
// the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05.
//   T-06  NOT_RUN with re-entry: G2 concurrent reservations never oversell, forced 40P01 deadlock leaves no partial effect, quantity
//         conservation per effect slot, reversal links once, reservation event chain under lock: all need a stock movement producer.
// Usage: node tests/b04-s4-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S4','b04_s4_postgres',{notRun:[['T-06','No stock can exist: no stock movement producer is admitted (opening import C22 HELD; goods receipt HELD in B04-S7), so G2 concurrent reservations (no oversell), the forced 40P01 deadlock rollback, quantity conservation per effect slot, the once-only reversal link and the reservation event chain under lock cannot be driven.',
  ['the first admitted stock movement producer with the INV_MOVEMENT / INV_RESERVATION effect kinds (K-3 handover on 058)','TR-01..TR-08 technical PASS and B04 admission for lots (C029)','the Q-2(i) native journal route for any FIN effect (MC04 combined ruling 2026-12-11)']]]});
