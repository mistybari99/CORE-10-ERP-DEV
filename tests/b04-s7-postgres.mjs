// B04 pre-build slice S7 (migration 073, provisional): PUR procure-to-pay as HELD storage (receipt key b04_s7_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S7.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s7-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S7','b04_s7_postgres',{notRun:[['T-06',"G3 three-way match (PO x receipt x invoice, exact match by default with tolerance as a setting), receipt into stock, supplier returns and credit notes need the PUR writers, which are HELD or not written, and posting (Q-2).",
  ["RecordPurchaseRequest: a demand source from its owning package (B05/B06/B07, Q-4) and an MC04 / Lane C Master correction adding purchase request line storage (DEMAND_SOURCE_HELD, D-34); PublishRFQ follows it (PURCHASE_REQUEST_SOURCE_HELD)", "the Q-2(i) native journal route for invoice posting (MC04 combined ruling 2026-12-11); RecognizeSupplierCreditNote stays a held contract with no route (A5)", "C/299 evidence producer for receipt evidence", "B07 agreement / grower contract for trade shipments (Q-4)"]]]});
