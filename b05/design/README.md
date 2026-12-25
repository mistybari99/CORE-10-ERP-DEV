# B05 design contracts (card B5-0, issue #185, lane L5)

`contracts.json` holds the contract each B05 card must meet. B5-0 writes these contracts before any
B05 code exists. The cards are B5-1 recipe/BOM, B5-2 transform/yield, B5-3 counter sale and B5-4 tender
and day close (Center H-21.4). B5-5 price list, B5-6 menu and prepared goods and B5-7 whole counter sale
taken back were split from B5-3, and B5-8 is a part of a sale returned, so that the counter sale can be BUILT while the rest is still DESIGN. The contracts come from the locked Master extract embedded in
`tools/package_gate.py` (`MASTER_EXTRACT`). They are pinned by its SHA-256, so a Master change turns
the check red until someone derives the contracts again.

All data here is synthetic design data. There is no real data, money, credential or provider in it.

## What a contract says

For each card:

- the B05 Master actions it owns, and its command functions `api.<snake_case action>`;
- the B05 Master tables it owns, each with the FK columns from the Master FK map (`fk_cross`);
- the forward edges it closes (`fe_edges`). These are FKs from earlier-package tables into its tables,
  which B04 keeps HELD until B05 builds the target;
- its postgres suite `tests/b05-<name>-postgres.mjs`, the receipt key, and the integrity case ids the
  suite must contain;
- the H-21.5 integrity items that do not apply to the card, each with a reason;
- what it depends on: earlier cards, and named B02/B03/B04 Master actions (B04 engines E1 journal,
  E2 stock writer, W4 cash shift);
- the exit-gate clauses it serves;
- `needs_control`: gaps the Center must decide. A contract records a gap; it never guesses.

Every B05 Master action and table that no card owns is listed in `not_in_b5_cards` with a reason.
Nothing in the Master is dropped silently. Held contracts stay `HELD`.

## Integrity case ids

`<card>-INT-NN`, where `NN` is the H-21.5 item number in `integrity_catalog`. Items I-01 to I-15 are
the engine integrity suite. I-16 to I-18 are the read checks. Example: `B5-2-INT-09` is FEFO when
tracked for B5-2. Case ids are stable: never renumber them.

## States

| State  | Meaning | Checked by |
|--------|---------|------------|
| DESIGN | Nothing is built. No migration may create the card's tables or `api.*` functions. | DESIGN guard (B5-0-13, B5-0-19) |
| BUILT  | The card is built and meets its contract. | BUILT checker (B5-0-14) |

A card that lands code while it is still DESIGN fails the check. So does a card marked BUILT that
misses part of its contract. The DESIGN guard also catches a view, materialized view, foreign table
or `SELECT ... INTO` of an owned name, and a `RENAME TO` or `SET SCHEMA` that lands one. It treats an
unqualified name as any schema. It refuses `CREATE SCHEMA mfg` or `com` while every card owning a
table there is DESIGN. It reads `EXECUTE` strings in DO blocks, but not a name built at run time.

## How a card moves from DESIGN to BUILT

The card's own PR changes its `state` to `BUILT`. The BUILT checker then needs all of the following:

1. Every owned table is created by a migration, with a `tenant_id` column. Its row level security is
   enabled and forced, and stays so after every later migration. A DO loop counts as well:
   `EXECUTE format('ALTER TABLE mfg.%I ...', t)` or `format('ALTER TABLE %s ...', t)`, over the
   `ARRAY[...]` the loop walks (the migration 060-064 and 084 form).
2. Every pinned FK column exists and is a foreign key to its Master target. A same-tenant composite
   key such as `(tenant_id, col)` counts. A later `DROP CONSTRAINT` or `DROP COLUMN` removes it.
3. Every forward edge the card closes is a real foreign key on the earlier-package table.
4. Every overload of every `api.*` function is `SECURITY DEFINER` with `search_path` exactly
   `pg_catalog, pg_temp`. Each name may be quoted on its own, as in `'pg_catalog', 'pg_temp'`.
   One quoted string such as `'pg_catalog, pg_temp'` is a single schema in PostgreSQL, so it fails.
   EXECUTE is revoked from PUBLIC after the overload is created. A direct
   `REVOKE ... ON FUNCTION|ROUTINE` counts, and so does `... ON ALL FUNCTIONS IN SCHEMA api`. The
   migration 092 loop also counts, if its query keeps `nspname = 'api'` and the function name with
   `=` or `IN`; `NOT IN` and `<>` do not count. A `CREATE OR REPLACE` with a new argument list is a
   new overload that needs its own revoke.
5. The suite file exists. Its code contains every integrity case id of the card. Block comments,
   whole-line comments and trailing `//` comments do not count.
6. The suite file name and its `receipt_key` are both named literally in `tests/postgres.py`.
   A whole-line `#` or `//` comment does not count; this is the same `code_lines` rule as
   `tools/ci_lanes.py`, so the two checks never disagree. The suite is never a `*.test.mjs` file,
   because `npm test` has no database.

The postgres runner (`tests/postgres.py`) then runs the suite on its own throwaway database,
migrated through the whole chain. It needs `<receipt_key> = pass`, and every case id must be
PASS. A NOT_RUN case means the card is not done, so it stays DESIGN.

`npm test` runs `tests/b05-contracts.test.mjs`. It is static and fast: it reads files only. B5-0
itself registers nothing in `tests/postgres.py`.
