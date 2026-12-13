# Synthetic PostgreSQL checks for B04

Run from the repository root on the prepared, non-root Linux workspace. Use
PostgreSQL 17.12, the existing Node dependencies and GNU patch. The optional
`k3` check imports the repository's Python suite helpers and uses its prepared
test dependencies. No service setup or download is performed.

```sh
python3 -B b04/codex-local/test_run_pg.py
python3 -B b04/codex-local/run_pg.py b04-s7md b04-s7
python3 -B b04/codex-local/run_pg.py b04-s1 b04-s11
python3 -B b04/codex-local/run_pg.py b03-s3a b03-s3b b03-s1 b03-s1r b03-s2 b03-hw1 b03-exit
python3 -B b04/codex-local/run_pg.py b01 b02-business-hierarchy b02-scoped-authority b02-request-lifecycle b02-effect-basis k3
```

Use `--help` for the allowed suite names. There is no connection argument.
The runner checks CORE10_PG_BIN, then the one-line absolute path in
`$HOME/.core10/pg17-bin`, then PATH or pg_config. The server uses the calling
UID and a fresh private Unix socket per suite. No TCP listener or inherited
connection settings are used. Only the bootstrap SQL role is named postgres.
Each cluster is stopped and removed on exit.

The runner applies S1 through S12 in numeric order, then G-FIN-01 and
[G-FIN-02](../handoff/G-FIN-02/NOTES.md). It applies patches within each
directory to temporary copies in filename order. It expects unpatched shared
files on this lane. It uses `tools/migrate.py` and the original Node suites,
which set up their actual roles and markers. It checks the process status,
per-case outcomes and named re-entry for NOT_RUN. All five MC04-S7MD
cases and the MC04-FIN02-R01 Treasury regression must pass. The latter
uses a real 082 request in the same database as the reviewed 077 budget
and reservation. B04 S1, S11, S7MD and B03 exit include
owner-preserving pg_dump, row and metadata equality, validated FK counts
and restricted-role denials on restore. The function census follows
`tests/postgres.py` for implicit range constructors. The trigger census covers
ops, fin, tre and pur. On 082 the restore must have 1,394 validated FKs.

The support-table gate reads source lines using `git show HEAD`. For `k3`
the runner creates a disposable local Git repository inside the private
tree and commits the copied migrations, patched governance files, tests,
tools and B04 design there. It removes that repository with the private
tree on exit. This checks the handoff without changing the lane index,
history or shared files. The Lead must repeat the gate at integration.

These are CODEX_LOCAL checks. Existing NOT_RUN cases retain their re-entry
conditions. Full pinned Docker, provider and exact-head CI remain with Lead.
