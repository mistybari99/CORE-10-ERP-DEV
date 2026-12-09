# S0 handoff (no migration)

State: READY_FOR_INTEGRATION. The full local suite (`python3 tests/postgres.py`) passed EXIT 0 with this patch and migrations 058–064
as revised for the MC04 ruling of 2026-12-08 16:08 (`b03_prebuild_postgres`: all eight B03 suites `pass`); the S0 suite also passes alone
with 058–063 and with 058–064, and S0-05 / S0-07 fail against the pushed pre-ruling 060 (FE-081, FE-087, RegisterPartyContact K-1).

## Delivered on b03/workspace
- `tests/b03-s0-postgres.mjs` (receipt key `b03_s0_postgres`): read-only readiness proofs S0-01..S0-08 and a nothing-written census.
  - S0-01 B02 prerequisites present (G 055, H 054, Q 056 tables and helpers, and the C017 helper `api._create_native_site`;
    057 `057_single_site_writer.sql` is the last canonical migration before B03).
  - S0-02 E-1 open: exactly the three B02 evidence pairs in `ops.artifact_provenance`, two typed-subject columns in `ops.artifact_typed_subject`.
  - S0-03 E-2 open: `pol.require_native_definition` admits only `APPROVAL` and `method_version_ref`.
  - S0-04 `b03/design/registry.json` complete and consistent (16 actions, held contracts with re-entry, settings with both directions
    and a non-zero safe default, one owner slice per table).
  - S0-05 database matches the registry slice by slice (tables FORCE RLS and append-only, K-1 and K-5 rows) for every applied slice
    migration; nothing of an unapplied slice exists.
  - S0-06 MC04 A5: the four absent B02 tables are not created; their four source columns have no FK and are CHECK (col IS NULL).
  - S0-07 MC04 C1: `b03/design/forward_edges.json` (exact 86 edges, ruled dispositions); per edge no FK, column absent or DB-enforced NULL
    or (15 `ops.effect_binding` targets) every insert refused 55000; no target created except `rpt.metric_definition` (AP06, zero rows).
  - S0-08 C017 single site writer: the functions that insert `org.site` are exactly `api._create_native_site` (definer, no app-writer
    EXECUTE), and no function created by a B03 migration inserts `org.site` or `iam.scope_registry`.
  S0-02 and S0-03 fail on purpose when an admission changes the pair list or the family list: the held parts then need re-entry.
- `b03/design/registry.json`: `slice_tables`, `reads_and_jobs`, `lifecycle_tables` added; S0-05 checks a lifecycle table (T/274
  `ops.dedup_case`: no-delete statement trigger and a guarded row transition) and a `HELD_NO_ROUTE` action (no K-1 / K-5 row).

## Shared-file patch (not committed to the shared file; README §4)
- `tests-postgres.patch` for `tests/postgres.py`: one generic B03 block after the Q (056) block. It runs every slice suite named in
  `b03/design/registry.json` `suites` that exists on disk and whose slice migration is in the chain (S0 has none), each on its own
  database migrated through the whole chain, and asserts
  `b03_<slice>_postgres == 'pass'`; receipt section `b03_prebuild_postgres`. Later slices add no further change to `tests/postgres.py`.

## Not changed
No migration, no K-1/K-5 row, no locale key, no workflow.

## MC04 ruling 2026-12-08 19:53 (revision on b03/workspace)
- No code change. S0 runs unchanged against the revised 058–064.
- Base: canonical `85d5005` merged one way (`4d12200`); the shared-file patches were regenerated and, applied in slice order on `4d12200`, reproduce the local shared files exactly. State stays READY_FOR_INTEGRATION.
- Evidence: every slice suite PASS on its own database, then the full suite `python3 tests/postgres.py` EXIT 0 (nine B03 suites pass incl. the E1C candidate; FK total 0/679; function_ownership.changed empty for 058–064; b02_gates.validate OK; unittest OK 132).

## Canonical sync 2026-12-09 (`8622825`, PR #39, C017) and renumbering (D-54, D-55)
- S0-01 now pins `057_single_site_writer.sql` as the last canonical migration and requires `api._create_native_site`; new S0-08 proves
  the single site writer and that no B03 function inserts `org.site` or `iam.scope_registry` (observed: 36 B03 functions, none writes).
- `tests-postgres.patch` regenerated on `e1f443a`: the B03 block now follows the canonical site_writer block; the return dict keeps both.
- Evidence: S0 PASS alone; full suite EXIT 0 on `e1f443a` (see `b03/reports/STATUS.md`). State stays READY_FOR_INTEGRATION.
