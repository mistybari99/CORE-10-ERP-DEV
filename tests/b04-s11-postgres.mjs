// B04 pre-build slice S11 (migration 077, provisional): TRE budget, commitments, policies, funds as HELD storage (receipt key b04_s11_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S11.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24). Checks: tests/lib-b04-storage.mjs T-01..T-05; T-06 NOT_RUN with re-entry.
// Usage: node tests/b04-s11-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
await storageSuite('S11','b04_s11_postgres',{notRun:[['T-06',"Budget headroom reservation and release under lock, commitment from purchase, credit and reserve policy publication need writers, which wait for B04 admission (B04_NOT_ADMITTED: PublishBudget, ReserveHeadroom, ReleaseCommitment, PublishCreditPolicy) and evidence or B07 targets for the rest.",
  ["B04 admission, then the TRE writers in the admitted slice (D-28)", "B07 agreement / forecast targets (MC04 combined ruling 2026-12-11 Q-4)", "C/299 evidence producer for bank instruments"]]]});
