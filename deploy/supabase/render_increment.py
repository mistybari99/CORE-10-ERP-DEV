"""Render ONE incremental Protected DEV release unit: migration N (or the range N-M) onto the verified ledger 001..N-1 (checksums asserted),
as plain SQL for a single transaction (one simple-query call, e.g. the Supabase SQL connector, or psql -1). Like render_release.py it grants c10_definer
(INHERIT, SET) to the migration owner for this unit only and revokes it before the ledger check. A range carries the exact bytes of N..M in
order, each followed by its own ledger row, so the whole range commits or nothing does. Deterministic; prints sha256 and size in bytes.
Generic batch (H-21.7, card U5): `next <ledger.jsonl> <output.sql>` takes the hosted ledger as read back by readonly-query.mjs with
deploy/supabase/ledger-readback.sql and renders N+1..M, M the reviewed commit's last migration, byte-identical to `N+1-M`. It refuses a ledger
that is not exactly 1..N (a gap), an applied migration whose ledger name or digest differs from the reviewed file (an edited applied
migration), a ledger ahead of the commit, and an empty batch; the unit re-asserts the same ledger inside its one transaction. It prints the
unit's sha256, size and range, and the rollback point (the ledger before). `verify <ledger.jsonl> <M>` is the read-back after the apply:
the ledger must be exactly 1..M with every digest equal to the reviewed file's.
Usage: python3 deploy/supabase/render_increment.py <N | N-M> <output.sql>
       python3 deploy/supabase/render_increment.py next <ledger.jsonl> <output.sql>
       python3 deploy/supabase/render_increment.py verify <ledger.jsonl> <M>"""
import json, re, sys
from hashlib import sha256
from pathlib import Path
root = Path(__file__).resolve().parents[2]
def refuse(why): sys.exit(f'render_increment: {why}')   # explicit checks (not assert): they hold under python -O too
files = sorted((root/'migrations').glob('*.sql'))
digest = lambda f: sha256(f.read_bytes()).hexdigest()
def ledger(path):
    # the JSON lines readonly-query.mjs prints for ledger-readback.sql: rows {sequence, name, sha256} in sequence order, all from result 1
    # (the SELECT; result 0 is BEGIN READ ONLY and returns no rows; checked against local PostgreSQL 16, review of #194)
    try: lines = Path(path).read_text('utf-8').splitlines()
    except (OSError, UnicodeDecodeError): refuse('ledger read-back cannot be read')
    rows = []
    for line in lines:
        try: r = json.loads(line)
        except ValueError: refuse('ledger read-back is not JSON lines')
        row = r.get('row') if isinstance(r, dict) and set(r) == {'result', 'row'} and r['result'] == 1 and type(r['result']) is int else None
        if not (isinstance(row, dict) and set(row) == {'sequence', 'name', 'sha256'} and type(row['sequence']) is int
                and isinstance(row['name'], str) and isinstance(row['sha256'], str) and re.fullmatch(r'[0-9a-f]{64}', row['sha256'])):
            refuse('ledger read-back row malformed')
        rows.append(row)
    if [r['sequence'] for r in rows] != list(range(1, len(rows)+1)): refuse('gap in the hosted ledger (not exactly 1..N)')
    if len(rows) > len(files): refuse('hosted ledger is ahead of the reviewed commit (unknown migration in database)')
    for r, f in zip(rows, files):
        if (r['name'], r['sha256']) != (f.name, digest(f)): refuse(f"applied migration {r['sequence']:03d} edited: the ledger name or digest differs from the reviewed file")
    listing = sha256(''.join(f"{r['sequence']}:{r['name']}:{r['sha256']}\n" for r in rows).encode()).hexdigest()
    return len(rows), listing
mode = sys.argv[1] if len(sys.argv) == 4 and sys.argv[1] in ('next', 'verify') else None
if mode == 'verify':
    if not re.fullmatch(r'[1-9]\d*', sys.argv[3]): refuse('usage: render_increment.py verify <ledger.jsonl> <M>')
    count, listing = ledger(sys.argv[2])
    if count != int(sys.argv[3]): refuse(f'ledger read back at {count:03d}, expected {int(sys.argv[3]):03d}')
    print(f'ledger read back: 001-{count:03d}, every digest equal to the reviewed file; listing sha256 {listing}')
    sys.exit(0)
if mode == 'next':
    applied, listing = ledger(sys.argv[2])
    n, last = applied + 1, len(files)
    if n > last: refuse(f'nothing to apply: the hosted ledger already ends at {applied:03d}, the reviewed commit\'s last migration')
    print(f'rollback point: hosted ledger 001-{applied:03d}, listing sha256 {listing}', file=sys.stderr)
else:
    m = re.fullmatch(r'(\d+)(?:-(\d+))?', sys.argv[1]) if len(sys.argv) == 3 else None
    if not m: refuse('usage: render_increment.py <N | N-M> <output.sql>')
    n, last = int(m.group(1)), int(m.group(2) or m.group(1))
if not 37 <= n <= last: refuse('expected 37 <= N <= M')
if not (last <= len(files) and [f.name[:3] for f in files[:last]] == [f'{i:03d}' for i in range(1, last+1)]): refuse('migrations 001..M not contiguous')
prior, targets = files[:n-1], files[n-1:last]
title = targets[0].name if n == last else f'{targets[0].name} .. {targets[-1].name}'
out = [f"-- CORE 10 Protected DEV increment: {title} onto the verified 001-{n-1:03d} ledger (render_increment.py).",
       "SELECT pg_advisory_xact_lock(63010, 1);", "DO $pre$ BEGIN",
       "IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'increment requires read committed'; END IF;",
       f"IF (SELECT count(*) FROM foundation.migration) <> {n-1} OR (SELECT max(sequence) FROM foundation.migration) <> {n-1} THEN RAISE EXCEPTION 'expected exactly {n-1} migrations'; END IF;"]
for i, f in enumerate(prior, 1):
    out.append(f"IF NOT EXISTS (SELECT FROM foundation.migration WHERE sequence={i} AND name='{f.name}' AND sha256='{sha256(f.read_bytes()).hexdigest()}') "
               f"THEN RAISE EXCEPTION 'ledger mismatch {f.name}'; END IF;")
out.append("IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('c10_definer','c10_app_writer','c10_app_reader') AND (rolsuper OR rolbypassrls OR rolcanlogin "
           "OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN RAISE EXCEPTION 'c10 role has unsafe attributes'; END IF;")
out.append("IF EXISTS (SELECT FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid WHERE r.rolname='c10_definer' AND a.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) "
           "AND (a.inherit_option OR a.set_option)) THEN RAISE EXCEPTION 'migration owner already holds c10_definer INHERIT/SET'; END IF;")
out += ["END $pre$;", "GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;  -- this unit only; revoked below"]
for i, target in enumerate(targets, n):
    out += [f"-- ===== {target.name}", target.read_text('utf-8'),
            f"INSERT INTO foundation.migration(sequence,name,sha256) VALUES ({i},'{target.name}','{sha256(target.read_bytes()).hexdigest()}');"]
out += ["REVOKE c10_definer FROM CURRENT_USER;",
        f"DO $post$ BEGIN IF (SELECT count(*) FROM foundation.migration) <> {last} OR (SELECT max(sequence) FROM foundation.migration) <> {last} "
        "THEN RAISE EXCEPTION 'unknown migration in database'; END IF; "
        "IF EXISTS (SELECT FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid WHERE r.rolname='c10_definer' AND a.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) "
        "AND (a.inherit_option OR a.set_option)) THEN RAISE EXCEPTION 'temporary c10_definer grant not revoked'; END IF; END $post$;"]
unit = "\n".join(out) + "\n"
if any(l.lstrip().startswith('\\') for l in unit.splitlines()): refuse('psql meta-command in unit')
Path(sys.argv[-1]).write_bytes(unit.encode('utf-8'))
print(sha256(unit.encode()).hexdigest(), len(unit.encode()), *([f'{n}-{last}'] if mode else []))
