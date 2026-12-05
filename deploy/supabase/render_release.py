"""Render the Protected DEV release bundle: migrations 008-036 onto the verified 001-007 ledger, as ONE plain-SQL unit (no psql meta-commands),
for a Supabase project whose migration owner is the non-superuser `postgres` role. Deterministic; prints the bundle's sha256.
Supabase (PostgreSQL 17, createrole_self_grant empty): the role that creates c10_* receives only ADMIN on it, so `ALTER ... OWNER TO c10_definer`
and creating in schema api (owned by c10_definer) fail. The bundle grants c10_definer (INHERIT, SET) to the migration owner for this unit only and
revokes it before the ledger check; the creator's ADMIN membership (no INHERIT, no SET) remains, as for any role it creates.
Usage: python3 deploy/supabase/render_release.py <output.sql>"""
import sys
from hashlib import sha256
from pathlib import Path
root = Path(__file__).resolve().parents[2]
files = sorted((root/'migrations').glob('*.sql'))[:36]   # later migrations ship as their own increments (render_increment.py)
assert len(files) == 36 and [f.name[:3] for f in files] == [f'{i:03d}' for i in range(1, 37)]
applied, rest = files[:7], files[7:]
roles = [l for l in (root/'migrations/034_restricted_runtime.sql').read_text().splitlines() if 'CREATE ROLE c10_' in l]
assert len(roles) == 3
out = ["-- CORE 10 B02 Protected DEV release bundle: migrations 008-036 onto the verified 001-007 ledger (render_release.py).",
       "SELECT pg_advisory_xact_lock(63010, 1);",
       "DO $pre$ BEGIN",
       "IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'release bundle requires read committed'; END IF;",
       "IF (SELECT count(*) FROM foundation.migration) <> 7 THEN RAISE EXCEPTION 'expected exactly the 7 B01 migrations'; END IF;"]
for i, f in enumerate(applied, 1):
    out.append(f"IF NOT EXISTS (SELECT FROM foundation.migration WHERE sequence={i} AND name='{f.name}' AND sha256='{sha256(f.read_bytes()).hexdigest()}') "
               f"THEN RAISE EXCEPTION 'ledger mismatch {f.name}'; END IF;")
out.append("IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('c10_definer','c10_app_writer','c10_app_reader') AND (rolsuper OR rolbypassrls OR rolcanlogin "
           "OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN RAISE EXCEPTION 'pre-existing c10 role has unsafe attributes'; END IF;")
out.append("IF EXISTS (SELECT FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid WHERE r.rolname IN ('c10_definer','c10_app_writer','c10_app_reader') "
           "AND a.member <> (SELECT oid FROM pg_roles WHERE rolname=current_user)) THEN RAISE EXCEPTION 'pre-existing c10 role has members'; END IF;")
out += ["END $pre$;", "DO $roles$ BEGIN", *roles, "END $roles$;",
        "GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;  -- this unit only; revoked below"]
for i, f in enumerate(rest, 8):
    out += [f"-- ===== {f.name}", f.read_text('utf-8'),
            f"INSERT INTO foundation.migration(sequence,name,sha256) VALUES ({i},'{f.name}','{sha256(f.read_bytes()).hexdigest()}');"]
out += ["REVOKE c10_definer FROM CURRENT_USER;",
        "DO $post$ BEGIN IF (SELECT count(*) FROM foundation.migration) <> 36 OR (SELECT max(sequence) FROM foundation.migration) <> 36 "
        "THEN RAISE EXCEPTION 'unknown migration in database'; END IF; END $post$;"]
bundle = "\n".join(out) + "\n"
assert not any(l.lstrip().startswith('\\') for l in bundle.splitlines()), 'psql meta-command in bundle'
Path(sys.argv[1]).write_text(bundle)
print(sha256(bundle.encode()).hexdigest(), len(bundle))
