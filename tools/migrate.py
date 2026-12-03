"""Render one atomic, ordered psql transaction. This tool never opens a connection."""
from hashlib import sha256
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
def migration_sql(directory: Path) -> str:
    files = sorted(directory.glob('*.sql'))
    if not files:
        raise ValueError('missing migration chain')
    lines = [r'\set ON_ERROR_STOP on', 'BEGIN;', "SELECT pg_advisory_xact_lock(63010, 1);",
             'CREATE SCHEMA IF NOT EXISTS foundation;',
             'REVOKE ALL ON SCHEMA foundation FROM PUBLIC;',
             '''CREATE TABLE IF NOT EXISTS foundation.migration (
                sequence integer PRIMARY KEY, name text UNIQUE NOT NULL,
                sha256 char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());''']
    for i, path in enumerate(files, 1):
        if not re.fullmatch(rf'{i:03d}_[a-z0-9_]+\.sql',path.name):
            raise ValueError('non-contiguous or invalid migration name: '+path.name)
        raw = path.read_bytes()
        digest = sha256(raw).hexdigest()
        lines.extend([f"""DO $ledger$ BEGIN
            IF EXISTS (SELECT FROM foundation.migration WHERE sequence = {i}
                       AND (sha256 <> '{digest}' OR name <> '{path.name}')) THEN
                RAISE EXCEPTION 'migration changed: {path.name}';
            END IF;
            IF NOT EXISTS (SELECT FROM foundation.migration WHERE sequence={i})
               AND EXISTS (SELECT FROM foundation.migration WHERE sequence>{i}) THEN
                RAISE EXCEPTION 'missing earlier migration: {path.name}';
            END IF;
            END $ledger$;""",
            f'SELECT NOT EXISTS (SELECT FROM foundation.migration WHERE sequence={i}) AS apply_next \\gset',
            r'\if :apply_next', raw.decode('utf-8'),
            f"INSERT INTO foundation.migration(sequence,name,sha256) VALUES ({i},'{path.name}','{digest}');",
            r'\endif'])
    lines.extend([f"DO $ledger$ BEGIN IF (SELECT count(*) FROM foundation.migration) <> {len(files)} THEN RAISE EXCEPTION 'unknown migration in database'; END IF; END $ledger$;", 'COMMIT;'])
    return '\n'.join(lines)+'\n'

if __name__ == '__main__':
    sys.stdout.write(migration_sql(ROOT/'migrations'))
