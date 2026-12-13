"""UI thread local runner (ui/workspace): one private PostgreSQL container on a Unix socket, the merged migrations plus the provisional
UI-xx read migrations (ui/migrations, applied after the numbered chain, in name order; on canonical they are numbered 067-078 and the folder
is absent), then each UI suite in its own database.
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

# The B04 suites (ui-b04-*, ui_b04_*) need the B04 writers and their UI reads (UI-07, UI-13). On the ui/workspace lane those writers were
# 067-078 of b04/workspace and the reads ui/migrations/b04 (PROVISIONAL), recognised by migration 077.
# Lead integration (CORE10_LEAD_INTEGRATION_PLAN_2026-12-12 Q02b, review round 1 IF-1/H-3): on canonical 077 is UI-12, the writers are
# numbered 084-099 (Q06-Q07) and UI-07/UI-13 become numbered reads (Q08). So the B04 suites run only where both the FIN-S11 writer file and
# the numbered UI-07 read exist (or the lane's ui/migrations/b04 reads); elsewhere they are reported as skipped, never as passed.
B04 = any((root / 'migrations').glob('[0-9][0-9][0-9]_b04_tre_budget_commitments.sql')) and (
    any((root / 'migrations').glob('[0-9][0-9][0-9]_ui07_b04_treasury_reads.sql')) or any((root / 'ui/migrations/b04').glob('UI-07*.sql')))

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
                    out[Path(suite).stem] = {'skipped': 'the B04 writers (FIN-S11) and their UI-07 read are not both in this checkout'}; continue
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
    # ui_goal_browser.py is the shared live shell the browser suites import, not a suite (Q02b review round 1 H-3).
    args = sys.argv[1:] or sorted(str(p.relative_to(root)) for p in [*(root / 'ui/tests').glob('ui-*-postgres.mjs'), *(root / 'ui/tests').glob('ui_*_browser.py')]
                                  if p.name != 'ui_goal_browser.py')
    raise SystemExit(main(args))
