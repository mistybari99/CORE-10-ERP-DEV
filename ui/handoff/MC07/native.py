"""CODEX_LOCAL only. Run from the disposable MC07 numbered tree with the UI delta applied."""
import os
from pathlib import Path
import shutil
import subprocess as sp
import sys
import tempfile

sys.path.insert(0, str(Path.cwd() / 'tools'))
from migrate import migration_sql

os.umask(0o077)
pg = Path(os.environ.get('CORE10_PG_BIN') or (Path.home() / '.core10/pg17-bin').read_text().strip())
assert pg.is_absolute() and os.getuid() != 0 and sys.argv[1:] and __debug__
env = {k: os.environ[k] for k in ('HOME', 'UI_SHOT_DIR', 'LD_LIBRARY_PATH') if k in os.environ}
env.update(PATH=str(pg) + ':' + os.environ['PATH'], CHROMIUM_PATH=shutil.which('chromium'), PGPASSFILE=os.devnull)
chain = migration_sql(Path('migrations'))
assert not list(Path('ui/migrations').rglob('UI-*.sql')), 'Use numbered reads only'


def run(*cmd, **kwargs):
    return sp.run(cmd, check=True, env=env, text=True, **kwargs)


def sql(query, database='postgres'):
    return run('psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-h', sock, '-U', 'postgres', '-d', database,
               input=query, stdout=sp.PIPE).stdout.strip()


def restore_books(db):
    backup = root / 'books.dump'
    run('pg_dump', '-h', sock, '-U', 'postgres', '-Fc', '-f', backup, db)
    sql('CREATE DATABASE restored')
    run('pg_restore', '-h', sock, '-U', 'postgres', '-e', '-d', 'restored', backup)
    query = """
        SELECT p.id, p.effective_from, p.state, r.id, r.state, a.seq, a.record_hash
          FROM fin.account_plan p JOIN ops.command_receipt r ON r.tenant_id=p.tenant_id
            AND r.action_key='PublishChartOfAccounts' AND r.result_projection->>'account_plan_id'=p.id::text
          JOIN aud.audit_record a ON a.tenant_id=p.tenant_id AND a.subject_table='fin.account_plan'
            AND a.subject_id=p.id AND a.action_key=r.action_key AND a.scope_id=r.scope_id;
        SELECT proowner::regrole, prosecdef, has_function_privilege('c10_app_writer',oid,'EXECUTE'),
            has_function_privilege('c10_app_reader',oid,'EXECUTE'), proacl
          FROM pg_proc WHERE oid='api.ui_b04_books(text,uuid,uuid)'::regprocedure;
        SELECT relrowsecurity, relforcerowsecurity, has_table_privilege('c10_app_writer',oid,'INSERT')
          FROM pg_class WHERE oid='fin.account_plan'::regclass;
        SELECT count(*), bool_and(convalidated) FROM pg_constraint WHERE contype='f';
        SELECT count(*) FROM ops.command_receipt WHERE action_key='PublishChartOfAccounts';
    """
    facts = sql(query, db)
    print('Plan, receipt, audit, ACL, RLS, foreign keys, publications', facts, sep='\n', flush=True)
    assert sql(query, 'restored') == facts
    plan, acl, rls, fks, count = facts.splitlines()
    assert '|2027-01-01|PUBLISHED|' in plan and '|COMMITTED|' in plan and count == '1'
    assert acl.startswith('c10_definer|t|t|f|') and '=X/' not in acl.replace('c10_app_writer=X/', '').replace('c10_definer=X/', '')
    assert rls == 't|t|f' and int(fks.split('|')[0]) > 0 and fks.endswith('|t')
    print('Books restore equal', flush=True)


with tempfile.TemporaryDirectory(prefix='m7-') as tmp:
    root = Path(tmp)
    data, sock = root / 'pg', root / 's'
    sock.mkdir(mode=0o700)
    run('initdb', '-D', data, '-U', 'postgres', '--auth-local=trust', '--auth-host=reject', '-E', 'UTF8', '--locale=C')
    try:
        run('pg_ctl', '-D', data, '-l', root / 'server.log', '-o',
            f"-k {sock} -c listen_addresses='' -c unix_socket_permissions=0700", '-w', 'start')
        pid = (data / 'postmaster.pid').read_text().splitlines()[0]
        assert Path('/proc', pid).stat().st_uid == os.getuid()
        assert sql("SELECT current_user,current_setting('server_version_num'),current_setting('listen_addresses')") == 'postgres|170012|'
        for suite in sys.argv[1:]:
            db = Path(suite).stem.replace('-', '_')
            assert db.isidentifier() and Path(suite).is_file()
            sql('CREATE DATABASE ' + db)
            sql(chain, db)
            assert sql('SELECT count(*),max(sequence) FROM foundation.migration', db) == '104|104'
            command = [sys.executable if suite.endswith('.py') else 'node', suite]
            if suite.startswith(('tests/b03-', 'tests/b04-')):
                command.append('local')
            print('PG17.12 migrations 001-104', *command, sock, db, flush=True)
            run(*command, sock, db)
            if db == 'ui_b04s1_browser':
                restore_books(db)
    finally:
        if (data / 'postmaster.pid').exists():
            run('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop')
print('private cluster removed')
