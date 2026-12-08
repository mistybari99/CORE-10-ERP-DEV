# IMG R2 handoff: companion changes to shared files (MC04 B4; Owner instruction 2026-12-08 19:54 step 5)

These patches change files outside `img/`. They are **not committed** to any shared file. They were applied, together with the numbered
migration, only in a detached scratch worktree, with local commits that were never pushed (the strict validator reads git HEAD). There they
ran: full `tests/postgres.py` exit 0, then `tools/b02_gates.validate` = True and `tests.test_b02_gates` 132 OK
(`img/reports/full_postgres_r2.md`).

Apply at B09 integration, from the repository root, on a commit whose tree is canonical `85d5005` or a later rebase of it:

```
bash img/handoff/build_migration.sh 057      # migrations/057_img_protected_boundary.sql, sha256 d02be0c9…a1e
git apply img/handoff/1-registry-work-class-rows.patch img/handoff/2-registry-counts-k01.patch \
          img/handoff/3-img-suite-wiring-and-gate.patch img/handoff/4-schema-inventories.patch img/handoff/5-governance.patch
```

All five apply cleanly to `85d5005` (`git apply --check`). If the base moves past 056, renumber (build script argument, the `:057` rows
in patches 1 and 3, the K-3 key in patch 5, the support_tables `migration` path) and re-measure the counts below.

| Patch | Files | Change | SHA-256 |
|---|---|---|---|
| 1-registry-work-class-rows | `tests/b02-guards-postgres.mjs` | pinned `sas.action_work_class` rows: 41 measured + 10 IMG rows `…:057`, in `ORDER BY action_key` position | `a944b4f2173c869eb3b7e7373616bc9203bc862e7370c789de352d1a48065d7f` |
| 2-registry-counts-k01 | `tests/b02-configuration-engine-postgres.mjs`, `tests/b02-capability-method-postgres.mjs` | K01 `iam.grantable_action` total and capability `boundary.grantable_rows`: **39 measured + 10 IMG rows = 49** (MC04 B4: actual baseline + actual rows; R1's "48" was 9 rows) | `416ba4e8dc452bd94456f3ae19cea1fb7e3f4ab49d7539e43433cf06736786df` |
| 3-img-suite-wiring-and-gate | `tests/postgres.py`, `tools/b02_gates.py`, `tests/fixtures/b02_receipt_valid.json`, `.github/workflows/b01.yml` | database `b09_img`; runs `img/tests/img-postgres.mjs`; img schema census (owner, ACL, forced RLS, policies, functions, triggers, FKs, direct SQL as both app roles) identical after dump/restore; receipt key `img_postgres`; owner census gains `img`. Gate `img_postgres` (16/16 exact, inventory pinned); pinned guards rows +10; `grantable_rows` 49; full-chain FK census 0/584 → **0/654** (+70 img FKs). Valid-receipt fixture updated with the same measured values. CI allow-list: 057, `img/`, the two files of patch 4 | `8a69ce079ada59c46689781bb48ad086b68e02ad7d9efc239abef7f3150afc65` |
| 4-schema-inventories | `tests/database.sql`, `tests/restricted-runtime-postgres.mjs`, `deploy/release-check.py` | `img` (and `sim`, which was missing) in the forced-RLS list and the app table-privilege list; `img` in every release-check core schema list | `e45dc09e24c7c5312f7e4b32582ca5c8c43562a549326b2374c8036327560bb5` |
| 5-governance | `governance/B02.json`, `governance/storage-sources.json` | K-3 `"057": "IMG"`, `may_replace.IMG = []` (no earlier function replaced; runtime backstop: changed []); support_tables +4 (`img.protected_setting_proposal`, `img.protected_setting`, `img.protected_source_refusal`, `img.command_schema`), count 65, mc04_review_count 36 (the two setting tables are marked for MC04: IMG-local settings store instead of `pol.*`) | `647c2ba886324ac4b3728c45d0c3f3151840b733b83f9f229c71e2a6886b6d9e` |

Measured on 001–056 (pinned image, PostgreSQL 17.12): `iam.grantable_action` 39, `sas.action_work_class` 41, validated FKs 584.
With 057: 49, 51, 654. The seven Master tables `img.*` are B09 Master tables (no support entry).

Not part of these patches: the Master corrections (MC04 adopts them) and B09 governance status notes beyond the K-3 row and the
support-table register.
