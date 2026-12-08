# S0 handoff (no migration)

State: READY_FOR_INTEGRATION. The full local suite (`python3 tests/postgres.py`) passed EXIT 0 with this patch and migrations 057–061
(`b03_prebuild_postgres`: every B03 suite `pass`); the S0 suite also passes alone with 057–062 and with 057–063.

## Delivered on b03/workspace
- `tests/b03-s0-postgres.mjs` (receipt key `b03_s0_postgres`): read-only readiness proofs S0-01..S0-05 and a nothing-written census.
  - S0-01 B02 prerequisites present (G 055, H 054, Q 056 tables and helpers; 056 is the last B02 migration).
  - S0-02 E-1 open: exactly the three B02 evidence pairs in `ops.artifact_provenance`, two typed-subject columns in `ops.artifact_typed_subject`.
  - S0-03 E-2 open: `pol.require_native_definition` admits only `APPROVAL` and `method_version_ref`.
  - S0-04 `b03/design/registry.json` complete and consistent (16 actions, held contracts with re-entry, settings with both directions
    and a non-zero safe default, one owner slice per table).
  - S0-05 database matches the registry slice by slice (tables FORCE RLS and append-only, K-1 and K-5 rows) for every applied slice
    migration; nothing of an unapplied slice exists.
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
