"""Run only against disposable, network-isolated PostgreSQL. No hosted connection option."""
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0, 'ui/tests')
import run_pg


def exercise(upgrade):
    with tempfile.TemporaryDirectory(prefix='ej13-') as tmp:
        sock = Path(tmp) / 'socket'
        sock.mkdir()
        cid, psql = run_pg.start(sock)
        try:
            db = 'ej13'
            psql('CREATE DATABASE ej13')
            chain = Path(tmp) / 'chain'
            chain.mkdir()
            for path in sorted(Path('migrations').glob('*.sql')):
                if int(path.name[:3]) > 113:
                    break
                (chain / path.name).write_bytes(path.read_bytes())
                if upgrade and path.name.startswith('112_'):
                    psql(run_pg.migration_sql(chain), db=db)
                    assert psql('SELECT count(*) FROM foundation.migration', db=db) == '112'
            psql(run_pg.migration_sql(chain), db=db)
            assert psql('SELECT max(sequence) FROM foundation.migration', db=db) == '113'
            # No reservation or change to the release ledger for this candidate.
            psql('BEGIN;\n' + Path('tests/candidates/ej13.sql').read_text() + '\nCOMMIT;', db=db)
            subprocess.run(['node', 'tests/ej13.mjs', str(sock), db], check=True)
            print('PASS', 'upgrade from 112' if upgrade else 'clean', flush=True)
        finally:
            subprocess.run([*run_pg.docker, 'stop', cid], check=True,
                           stdout=subprocess.DEVNULL, env=run_pg.env)


if __name__ == '__main__':
    exercise(False)
    exercise(True)
