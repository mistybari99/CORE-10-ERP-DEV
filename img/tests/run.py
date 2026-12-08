"""IMG workstream test harness (img/ only; not wired into tests/postgres.py).

Starts ONE private PostgreSQL container from the exact image pinned by tests/postgres.py (no network, Unix socket only, tmpfs data),
applies the branch's migration chain (tools/migrate.migration_sql, the same renderer tests/postgres.py uses) to a fresh database,
then the unnumbered IMG candidate SQL (img/sql/*.sql, in name order, one transaction each), then runs the node suite
img/tests/img-postgres.mjs against that database through a restricted LOGIN role it creates itself.

Usage:
  python3 img/tests/run.py                 # full run: migrations + img/sql + suite; writes img/reports/test_run.json
  python3 img/tests/run.py --without-img   # fail-first evidence: migrations only, the suite must fail; writes img/reports/fail_first.json
  python3 img/tests/run.py --out NAME.json # same run, report written to img/reports/NAME.json instead
Synthetic data only. Requires a running Docker daemon and the pinned image already pulled (docker pull <image>).
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib, json, os, subprocess, sys, time

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'tools'))
from migrate import migration_sql  # noqa: E402

PINNED = 'postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7'
docker = ['docker', '--host=unix:///var/run/docker.sock']
env = {k: v for k, v in os.environ.items() if k not in ('DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH')}


def pinned_image_from_tests():
    """The image string is read from tests/postgres.py so this harness cannot drift from it."""
    text = (root / 'tests/postgres.py').read_text()
    line = next(l for l in text.splitlines() if l.startswith('image = '))
    image = line.split("'")[1]
    assert image == PINNED, ('tests/postgres.py image changed', image)
    return image


def main(argv):
    without_img = '--without-img' in argv
    image = pinned_image_from_tests()
    img_sql = sorted((root / 'img/sql').glob('*.sql'))
    with TemporaryDirectory(prefix='img-pg-') as tmp:
        sock = Path(tmp) / 'socket'
        sock.mkdir()
        os.chmod(sock, 0o777)
        cid = subprocess.run([*docker, 'run', '--pull=never', '--rm', '-d', '--network', 'none',
                              '--mount', f'type=bind,src={sock},dst=/var/run/postgresql', '--tmpfs', '/var/lib/postgresql/data',
                              '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image, '-c', 'listen_addresses='],
                             check=True, capture_output=True, text=True, env=env).stdout.strip()

        def psql(sql, db='postgres'):
            r = subprocess.run([*docker, 'exec', '-i', cid, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db],
                               input=sql, capture_output=True, text=True, env=env)
            if r.returncode:
                raise RuntimeError(r.stderr.strip()[-4000:])
            return r.stdout.strip()
        try:
            for _ in range(240):
                ok = subprocess.run([*docker, 'exec', cid, 'pg_isready', '-U', 'postgres'], capture_output=True, env=env).returncode == 0
                if ok and subprocess.run([*docker, 'exec', cid, 'cat', '/proc/1/comm'], capture_output=True, text=True, env=env).stdout.strip() == 'postgres':
                    break
                time.sleep(.25)
            else:
                raise RuntimeError('PostgreSQL did not start')
            db = 'img_candidate'
            psql(f'CREATE DATABASE {db}')
            psql(migration_sql(root / 'migrations'), db=db)
            ledger = psql('SELECT count(*) FROM foundation.migration', db=db)
            applied = []
            if not without_img:
                for f in img_sql:
                    psql('\\set ON_ERROR_STOP on\nBEGIN;\n' + f.read_text() + '\nCOMMIT;\n', db=db)
                    applied.append({'file': str(f.relative_to(root)), 'sha256': hashlib.sha256(f.read_bytes()).hexdigest()})
            server = psql('SHOW server_version')
            node_env = {'PATH': os.environ['PATH'], 'PGPASSFILE': os.devnull}
            suite = subprocess.run(['node', str(root / 'img/tests/img-postgres.mjs'), 'local', str(sock), db],
                                   capture_output=True, text=True, env=node_env, cwd=str(root))
            try:
                out = json.loads(suite.stdout)
            except ValueError:
                out = {'unparsed_stdout': suite.stdout[-4000:]}
            report = {'mode': 'without_img_sql (fail-first)' if without_img else 'full',
                      'postgres': server, 'image': image, 'migrations_applied': int(ledger),
                      'migration_head': sorted(p.name for p in (root / 'migrations').glob('*.sql'))[-1],
                      'base_commit': subprocess.run(['git', 'rev-parse', 'HEAD'], capture_output=True, text=True, cwd=str(root)).stdout.strip(),
                      'img_sql': applied,
                      'suite_file': {'file': 'img/tests/img-postgres.mjs', 'sha256': hashlib.sha256((root / 'img/tests/img-postgres.mjs').read_bytes()).hexdigest()},
                      'suite_exit_code': suite.returncode,
                      'suite_stderr_tail': suite.stderr[-3000:], 'suite': out,
                      'generated_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
            name = 'fail_first.json' if without_img else 'test_run.json'
            if '--out' in argv:
                name = argv[argv.index('--out') + 1]
                assert name.endswith('.json') and '/' not in name, name
            (root / 'img/reports' / name).write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
            s = out.get('summary', {}) if isinstance(out, dict) else {}
            print(json.dumps({'report': f'img/reports/{name}', 'exit': suite.returncode, 'summary': s}, indent=2))
            return suite.returncode
        finally:
            subprocess.run([*docker, 'stop', '--time', '2', cid], capture_output=True, env=env)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
