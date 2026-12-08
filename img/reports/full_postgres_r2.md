# Full canonical run, IMG R2 (2026-12-08)

**Result: `tests/postgres.py` exit 0; `tools/b02_gates.validate(receipt)` = True; `tests.test_b02_gates` 132 tests OK.**

What ran: base canonical `85d5005` (via `img/workspace-r2` at `05411b8`), plus `migrations/057_img_protected_boundary.sql` built by
`img/handoff/build_migration.sh 057` (sha256 `d02be0c9…a1e`), plus the five companion patches of `img/handoff/`. They were applied in a
detached scratch worktree with local-only commits, never pushed. Pinned image `postgres@sha256:1eff563f…50d7`, PostgreSQL 17.12;
57 migrations, head `057_img_protected_boundary.sql`. Receipt: `full_postgres_r2_receipt.json` (sha256 in `full_postgres_r2.json`).

| Check | Result |
|---|---|
| Every existing receipt section (54) | pass; strict gates validate every one by name |
| `img_postgres` (new) | 16/16 IMG tests; img census identical after dump/restore: 11 tables (FORCE RLS), 22 policies, 24 img functions, 11 `api.img_*`, 33 triggers, 70 validated FKs, 0 app privileges, 0 app schema USAGE, direct SQL denied to both app roles, 10 registry rows, 11 command-schema rows |
| K-3 runtime backstop | 057 checked; changed [] (no earlier function touched); violations [] |
| Static K-3, support tables, downstream preconditions, run-id scan | pass |
| Registry counts (MC04 B4: measured baseline + actual rows) | `iam.grantable_action` 39 + 10 = 49 (K01 and capability `grantable_rows`); `sas.action_work_class` 41 + 10 = 51; full-chain FKs 0/584 → 0/654 |
| `npm run typecheck`, `npm test`, `tests/browser.py` | exit 0 |
| `deploy/release-check.py` database part | identical to canonical `85d5005` except the new 057 increment hash; 0 tables without forced RLS, 0 c10 grants outside core (img listed), 0 Data API grants |
| `deploy/release-check.py` worker equivalence | **fails here, identically on untouched canonical `85d5005`**: the local Worker host does not start in this container (environment, not IMG) |
| `tools/scan.py` (gitleaks) | **not run**: the pinned gitleaks image cannot be pulled; the network policy blocks `pkg-containers.githubusercontent.com` |

Iterations before the green run (all on the companion side, none in img/sql):
1. `b02-capability-method` pinned `grantable_rows` 39, a third registry-count pin → patch 2 also sets it to 49.
2. The new img census had an extra `)`, and then `ORDER BY 1` inside `json_agg` (which sorts by a constant), so the order of the
   restored copy differed → explicit sort keys (patch 3).
3. The strict gates pin the full-chain FK census → 0/654, the guards rows, and `grantable_rows`; fixture updated with the measured values.

Toolchain here differs from CI: node v22.23.5 (CI v24.22.3), Python 3.12.3 (CI 3.12.14), Chrome for Testing 158 (CI 156). Python
Playwright 1.62.0 was installed from `.github/ci/b01-browser.lock` with its hashes.
