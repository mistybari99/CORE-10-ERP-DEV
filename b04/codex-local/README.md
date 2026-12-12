# Synthetic PostgreSQL checks for B04

Run from the repository root on the prepared, non-root Linux workspace. Use
PostgreSQL 17.12, the existing Node dependencies and GNU patch. The optional
`k3` check imports the repository's Python suite helpers and uses its prepared
test dependencies. No service setup or download is performed.

```sh
python3 -B b04/codex-local/test_run_pg.py
python3 -B b04/codex-local/run_pg.py b04-s1 b04-s11
python3 -B b04/codex-local/run_pg.py b03-s1 b03-s1r b03-s2 b03-hw1 b03-exit
python3 -B b04/codex-local/run_pg.py b01 b02-business-hierarchy b02-scoped-authority b02-request-lifecycle b02-effect-basis k3
```

Use `--help` for the allowed suite names. There is no connection argument.
The runner checks CORE10_PG_BIN, then the one-line absolute path in
`$HOME/.core10/pg17-bin`, then PATH or pg_config. The server uses the calling
UID and a fresh private Unix socket per suite. No TCP listener or inherited
connection settings are used. Only the bootstrap SQL role is named postgres.
Each cluster is stopped and removed on exit.

S1 through S12 patches in numeric order and the G-FIN-01 patches are applied
to temporary copies in filename order. The runner expects unpatched shared
files on this lane. It uses `tools/migrate.py` and the original Node suites,
which set up their actual roles and markers. It checks the process status,
per-case outcomes and named re-entry for NOT_RUN. S1 and S11 include
owner-preserving pg_dump, row and metadata equality, validated FK counts
and restricted-role denials on restore. The function census follows
`tests/postgres.py` for implicit range constructors. The trigger census covers
ops, fin and tre. The K-3 support-table gate reads the actual Git HEAD.

These are CODEX_LOCAL checks. Existing NOT_RUN cases retain their re-entry
conditions. Full pinned Docker, provider and exact-head CI remain with Lead.
