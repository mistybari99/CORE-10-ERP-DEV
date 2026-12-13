"""UI thread local runner (ui/workspace): one private PostgreSQL container on a Unix socket, the merged migrations plus the provisional
UI-xx read migrations (ui/migrations, applied after the numbered chain, in name order), then each UI suite in its own database.
It never touches tests/postgres.py (a shared file); at integration the Lead may add these suites there (ui/handoff/*/postgres.py.patch).
Usage: python3 ui/tests/run_pg.py [suite ...]     (default: every ui/tests/ui-*-postgres.mjs and ui/tests/ui_*_browser.py). Prints one JSON receipt.
Browser suites need CHROMIUM_PATH; UI_SHOT_DIR (optional) receives phone-width screenshots."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json, os, subprocess, sys, time

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'tools'))
from migrate import migration_sql

image = 'postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7'
docker = ['docker', '--host=unix:///var/run/docker.sock']
env = {k: v for k, v in os.environ.items() if not k.startswith('DOCKER_')}

# The B04 writers (067-078) are on b04/workspace, not canonical: their UI reads (ui/migrations/b04, PROVISIONAL) and suites (ui-b04-*,
# ui_b04_*) run only where migration 077 exists; elsewhere they are reported as skipped, never as passed.
# Lead integration (CORE10_LEAD_INTEGRATION_PLAN_2026-12-12 Q02b): on canonical 077 is UI-12, so the B04 writers are recognised by the
# FIN-S11 file name (whatever its number), not by the number 077.
B04 = any((root / 'migrations').glob('[0-9][0-9][0-9]_b04_tre_budget_commitments.sql'))

def ui_sql():
    files = sorted((root / 'ui/migrations').glob('UI-*.sql')) + (sorted((root / 'ui/migrations/b04').glob('UI-*.sql')) if B04 else [])
    return '\n'.join(p.read_text() for p in files)

def start(socket_dir):
    cid = subprocess.run([*docker, 'run', '--pull=never', '--rm', '-d', '--network', 'none', '--mount', f'type=bind,src={socket_dir},dst=/var/run/postgresql',
                          '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image, '-c', 'listen_addresses='],
                         check=True, capture_output=True, text=True, env=env).stdout.strip()
    for _ in range(160):
        ok = subprocess.run([*docker, 'exec', cid, 'pg_isready', '-U', 'postgres'], capture_output=True, env=env).returncode == 0
        if ok and subprocess.run([*docker, 'exec', cid, 'cat', '/proc/1/comm'], capture_output=True, text=True, env=env).stdout.strip() == 'postgres': break
        time.sleep(.25)
    else: raise RuntimeError('PostgreSQL did not start')
    def psql(sql, db='postgres'):
        r = subprocess.run([*docker, 'exec', '-i', cid, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], input=sql, capture_output=True, text=True, env=env)
        if r.returncode: raise RuntimeError(r.stderr.strip()[-3000:])
        return r.stdout.strip()
    return cid, psql

def main(suites):
    out = {}
    with TemporaryDirectory(prefix='core10-ui-pg-') as tmp:
        sock = Path(tmp) / 'socket'; sock.mkdir()
        cid, psql = start(sock)
        try:
            chain = migration_sql(root / 'migrations') + '\n' + ui_sql()
            fenv = {'PATH': os.environ['PATH'], 'PGPASSFILE': os.devnull, 'HOME': os.environ.get('HOME', '/tmp'),
                    **{k: os.environ[k] for k in ('CHROMIUM_PATH', 'UI_SHOT_DIR') if k in os.environ}}
            for suite in suites:
                if 'b04' in Path(suite).stem and not B04:
                    out[Path(suite).stem] = {'skipped': 'B04 writers (migration 077) are not in this checkout'}; continue
                db = 'ui_' + Path(suite).stem.replace('-', '_')
                psql(f'CREATE DATABASE {db}'); psql(chain, db=db)
                runner = [sys.executable] if suite.endswith('.py') else ['node']
                r = subprocess.run([*runner, str(root / suite), str(sock), db], capture_output=True, text=True, env=fenv, cwd=root)
                body = json.loads(r.stdout) if r.stdout.strip().startswith('{') else {'stderr': r.stderr[-3000:], 'stdout': r.stdout[-1500:]}
                out[Path(suite).stem] = body
                if r.returncode: out.setdefault('_failed', []).append(Path(suite).stem)
        finally:
            subprocess.run([*docker, 'rm', '-f', cid], capture_output=True, env=env)
    print(json.dumps(out, indent=1))
    return 1 if out.get('_failed') else 0

if __name__ == '__main__':
    args = sys.argv[1:] or sorted(str(p.relative_to(root)) for p in [*(root / 'ui/tests').glob('ui-*-postgres.mjs'), *(root / 'ui/tests').glob('ui_*_browser.py')])
    raise SystemExit(main(args))
