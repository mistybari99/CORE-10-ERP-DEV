"""Render ONE incremental Protected DEV release unit: migration N onto the verified ledger 001..N-1 (checksums asserted), as plain SQL
for a single transaction (Supabase apply_migration / Management API query / psql -1). Like render_release.py it grants c10_definer
(INHERIT, SET) to the migration owner for this unit only and revokes it before the ledger check. Deterministic; prints sha256 and size.
Usage: python3 deploy/supabase/render_increment.py <N> <output.sql>"""
import sys
from hashlib import sha256
from pathlib import Path
root = Path(__file__).resolve().parents[2]
n = int(sys.argv[1]); assert n >= 37
files = sorted((root/'migrations').glob('*.sql'))
assert [f.name[:3] for f in files[:n]] == [f'{i:03d}' for i in range(1, n+1)]
prior, target = files[:n-1], files[n-1]
out = [f"-- CORE 10 Protected DEV increment: {target.name} onto the verified 001-{n-1:03d} ledger (render_increment.py).",
       "SELECT pg_advisory_xact_lock(63010, 1);", "DO $pre$ BEGIN",
       "IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'increment requires read committed'; END IF;",
       f"IF (SELECT count(*) FROM foundation.migration) <> {n-1} OR (SELECT max(sequence) FROM foundation.migration) <> {n-1} THEN RAISE EXCEPTION 'expected exactly {n-1} migrations'; END IF;"]
for i, f in enumerate(prior, 1):
    out.append(f"IF NOT EXISTS (SELECT FROM foundation.migration WHERE sequence={i} AND name='{f.name}' AND sha256='{sha256(f.read_bytes()).hexdigest()}') "
               f"THEN RAISE EXCEPTION 'ledger mismatch {f.name}'; END IF;")
out += ["END $pre$;", "GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;  -- this unit only; revoked below",
        f"-- ===== {target.name}", target.read_text('utf-8'),
        f"INSERT INTO foundation.migration(sequence,name,sha256) VALUES ({n},'{target.name}','{sha256(target.read_bytes()).hexdigest()}');",
        "REVOKE c10_definer FROM CURRENT_USER;",
        f"DO $post$ BEGIN IF (SELECT count(*) FROM foundation.migration) <> {n} OR (SELECT max(sequence) FROM foundation.migration) <> {n} "
        "THEN RAISE EXCEPTION 'unknown migration in database'; END IF; END $post$;"]
unit = "\n".join(out) + "\n"
assert not any(l.lstrip().startswith('\\') for l in unit.splitlines()), 'psql meta-command in unit'
Path(sys.argv[2]).write_text(unit)
print(sha256(unit.encode()).hexdigest(), len(unit))
